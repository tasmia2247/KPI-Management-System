import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSource, type EntityManager, Repository } from 'typeorm';
import type { AuthUser } from '../../common/auth.js';
import { CACHE, CacheService } from '../../common/cache.service.js';
import {
  ChangeRequestType,
  NotificationType,
  RequestStatus,
  Role,
} from '../../common/enums.js';
import {
  Kpi,
  KpiChangeRequest,
  Kra,
  LibraryVersion,
} from '../../entities/index.js';
import { AuditLogService, diff } from '../audit-log/audit-log.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  type ChangeRequestDto,
  type DecideRequestDto,
  KpiDto,
  KraDto,
  UpdateKpiDto,
  UpdateKraDto,
} from './library.dto.js';

/** Fields whose change produces a new library version (FR-2.8). */
const KRA_DEFINITION: (keyof Kra)[] = ['code', 'name', 'description'];
const KPI_DEFINITION: (keyof Kpi)[] = [
  'code', 'kraId', 'name', 'description', 'measurementDefinition', 'unit',
  'target', 'measurementType', 'evidenceRequired',
];

export interface Library {
  kras: Kra[];
  kpis: Kpi[];
}

/**
 * HR-owned KRA/KPI library (BR-1). Nothing is ever physically deleted:
 * definitions are deactivated and every version is kept (FR-2.8, FR-2.9).
 */
@Injectable()
export class LibraryService {
  constructor(
    @InjectRepository(Kra) private readonly kras: Repository<Kra>,
    @InjectRepository(Kpi) private readonly kpis: Repository<Kpi>,
    @InjectRepository(LibraryVersion)
    private readonly versions: Repository<LibraryVersion>,
    @InjectRepository(KpiChangeRequest)
    private readonly requests: Repository<KpiChangeRequest>,
    private readonly dataSource: DataSource,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
    private readonly notifications: NotificationsService,
  ) {}

  /** The whole library, cached; callers filter in memory. */
  all(): Promise<Library> {
    return this.cache.wrap(`${CACHE.library.ns}:all`, CACHE.library.ttl, async () => ({
      kras: await this.kras.find({ order: { code: 'ASC' } }),
      kpis: await this.kpis.find({ order: { code: 'ASC' } }),
    }));
  }

  /** HR sees everything; other roles only the approved, active library. */
  async list(user: AuthUser): Promise<Library> {
    const lib = await this.all();
    if (user.role === Role.HR_ADMIN) return lib;
    const kras = lib.kras.filter((k) => k.isActive);
    const activeKra = new Set(kras.map((k) => k.id));
    return {
      kras,
      kpis: lib.kpis.filter((k) => k.isActive && activeKra.has(k.kraId)),
    };
  }

  async getKpi(id: string): Promise<Kpi | undefined> {
    return (await this.all()).kpis.find((k) => k.id === id);
  }

  async getKra(id: string): Promise<Kra | undefined> {
    return (await this.all()).kras.find((k) => k.id === id);
  }

  listVersions(entityType: 'KRA' | 'KPI', entityId: string) {
    return this.versions.find({
      where: { entityType, entityId },
      order: { version: 'DESC' },
    });
  }

  private snapshot(m: EntityManager, type: 'KRA' | 'KPI', row: Kra | Kpi, actor: AuthUser, note?: string) {
    const { createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, ...definition } =
      row as unknown as Record<string, unknown>;
    return m.insert(LibraryVersion, {
      entityType: type,
      entityId: row.id,
      version: row.version,
      snapshot: definition,
      changeNote: note ?? null,
      createdBy: actor.id,
    });
  }

  // ---- KRA ---------------------------------------------------------------

  async createKra(actor: AuthUser, dto: KraDto, m?: EntityManager): Promise<Kra> {
    const run = async (em: EntityManager) => {
      const row = await em.save(
        em.create(Kra, {
          code: dto.code.trim().toUpperCase(),
          name: dto.name.trim(),
          description: dto.description ?? '',
          departmentIds: dto.departmentIds ?? [],
          isActive: dto.isActive ?? true,
          version: 1,
          createdBy: actor.id,
          updatedBy: actor.id,
        }),
      );
      await this.snapshot(em, 'KRA', row, actor, dto.changeNote);
      await this.audit.log({
        actor,
        action: 'KRA_CREATED',
        entityType: 'Kra',
        entityId: row.id,
        newValue: dto,
        manager: em,
      });
      return row;
    };
    const row = m ? await run(m) : await this.dataSource.transaction(run);
    this.cache.invalidate(CACHE.library.ns);
    return row;
  }

  async updateKra(actor: AuthUser, id: string, dto: UpdateKraDto, m?: EntityManager): Promise<Kra> {
    const run = async (em: EntityManager) => {
      const row = await em.findOne(Kra, { where: { id } });
      if (!row) throw new NotFoundException('KRA not found');
      const { changeNote, ...fields } = dto;
      const changes = diff(row, {
        ...fields,
        code: fields.code?.trim().toUpperCase(),
        name: fields.name?.trim(),
      });
      if (!changes) return row;
      const bump = KRA_DEFINITION.some((f) => f in changes.new);
      Object.assign(row, changes.new, {
        version: bump ? row.version + 1 : row.version,
        updatedBy: actor.id,
      });
      await em.save(row);
      if (bump) await this.snapshot(em, 'KRA', row, actor, changeNote);
      await this.audit.log({
        actor,
        action: dto.isActive === false ? 'KRA_DEACTIVATED' : 'KRA_UPDATED',
        entityType: 'Kra',
        entityId: id,
        oldValue: changes.old,
        newValue: { ...changes.new, version: row.version },
        reason: changeNote,
        manager: em,
      });
      return row;
    };
    const row = m ? await run(m) : await this.dataSource.transaction(run);
    this.cache.invalidate(CACHE.library.ns);
    return row;
  }

  // ---- KPI ---------------------------------------------------------------

  async createKpi(actor: AuthUser, dto: KpiDto, m?: EntityManager): Promise<Kpi> {
    const run = async (em: EntityManager) => {
      const kra = await em.findOne(Kra, { where: { id: dto.kraId } });
      if (!kra) throw new BadRequestException('Select a valid KRA for this KPI.');
      const row = await em.save(
        em.create(Kpi, {
          code: dto.code.trim().toUpperCase(),
          kraId: dto.kraId,
          name: dto.name.trim(),
          description: dto.description ?? '',
          measurementDefinition: dto.measurementDefinition ?? '',
          unit: dto.unit ?? '%',
          target: dto.target ?? '',
          measurementType: dto.measurementType,
          evidenceRequired: dto.evidenceRequired ?? false,
          departmentIds: dto.departmentIds ?? [],
          designationIds: dto.designationIds ?? [],
          isActive: dto.isActive ?? true,
          version: 1,
          createdBy: actor.id,
          updatedBy: actor.id,
        }),
      );
      await this.snapshot(em, 'KPI', row, actor, dto.changeNote);
      await this.audit.log({
        actor,
        action: 'KPI_CREATED',
        entityType: 'Kpi',
        entityId: row.id,
        newValue: dto,
        manager: em,
      });
      return row;
    };
    const row = m ? await run(m) : await this.dataSource.transaction(run);
    this.cache.invalidate(CACHE.library.ns);
    return row;
  }

  async updateKpi(actor: AuthUser, id: string, dto: UpdateKpiDto, m?: EntityManager): Promise<Kpi> {
    const run = async (em: EntityManager) => {
      const row = await em.findOne(Kpi, { where: { id } });
      if (!row) throw new NotFoundException('KPI not found');
      if (dto.kraId && !(await em.findOne(Kra, { where: { id: dto.kraId } }))) {
        throw new BadRequestException('Select a valid KRA for this KPI.');
      }
      const { changeNote, ...fields } = dto;
      const changes = diff(row, {
        ...fields,
        code: fields.code?.trim().toUpperCase(),
        name: fields.name?.trim(),
      });
      if (!changes) return row;
      const bump = KPI_DEFINITION.some((f) => f in changes.new);
      Object.assign(row, changes.new, {
        version: bump ? row.version + 1 : row.version,
        updatedBy: actor.id,
      });
      await em.save(row);
      if (bump) await this.snapshot(em, 'KPI', row, actor, changeNote);
      await this.audit.log({
        actor,
        action: dto.isActive === false ? 'KPI_DEACTIVATED' : 'KPI_UPDATED',
        entityType: 'Kpi',
        entityId: id,
        oldValue: changes.old,
        newValue: { ...changes.new, version: row.version },
        reason: changeNote,
        manager: em,
      });
      return row;
    };
    const row = m ? await run(m) : await this.dataSource.transaction(run);
    this.cache.invalidate(CACHE.library.ns);
    return row;
  }

  // ---- Change requests (FR-2.5, OI-15) -----------------------------------

  private async validatePayload(type: ChangeRequestType, payload: unknown) {
    const cls = {
      [ChangeRequestType.NEW_KRA]: KraDto,
      [ChangeRequestType.NEW_KPI]: KpiDto,
      [ChangeRequestType.CHANGE_KRA]: UpdateKraDto,
      [ChangeRequestType.CHANGE_KPI]: UpdateKpiDto,
    }[type];
    const instance = plainToInstance(cls as typeof KraDto, payload);
    const errors = await validate(instance, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    if (errors.length) {
      throw new BadRequestException({
        message: 'The proposed definition is not valid.',
        details: errors.flatMap((e) => Object.values(e.constraints ?? {})),
      });
    }
    return instance;
  }

  async createRequest(actor: AuthUser, dto: ChangeRequestDto) {
    const isChange = [ChangeRequestType.CHANGE_KRA, ChangeRequestType.CHANGE_KPI].includes(dto.type);
    if (isChange) {
      const target =
        dto.type === ChangeRequestType.CHANGE_KRA
          ? await this.getKra(dto.targetId ?? '')
          : await this.getKpi(dto.targetId ?? '');
      if (!target) throw new BadRequestException('Select the KRA/KPI to change.');
    }
    await this.validatePayload(dto.type, dto.payload);
    const row = await this.requests.save(
      this.requests.create({
        type: dto.type,
        targetId: dto.targetId ?? null,
        payload: dto.payload,
        justification: dto.justification.trim(),
        requestedById: actor.id,
        requestedDepartmentId: actor.departmentId,
        createdBy: actor.id,
        updatedBy: actor.id,
      }),
    );
    await this.audit.log({
      actor,
      action: 'KPI_CHANGE_REQUESTED',
      entityType: 'KpiChangeRequest',
      entityId: row.id,
      newValue: dto,
    });
    await this.notifications.notify({
      userIds: await this.notifications.userIdsByRole(Role.HR_ADMIN),
      type: NotificationType.CHANGE_REQUEST,
      title: 'New KRA/KPI request',
      message: `${actor.displayName} submitted a library request for HR review.`,
      link: '/hr/requests',
    });
    return row;
  }

  listRequests(user: AuthUser, status?: RequestStatus) {
    return this.requests.find({
      where: {
        ...(user.role === Role.HR_ADMIN ? {} : { requestedById: user.id }),
        ...(status ? { status } : {}),
      },
      order: { createdAt: 'DESC' },
    });
  }

  /** HR approves (applying the proposal as a new version) or rejects. */
  async decideRequest(actor: AuthUser, id: string, dto: DecideRequestDto) {
    const req = await this.requests.findOne({ where: { id } });
    if (!req) throw new NotFoundException('Request not found');
    if (req.status !== RequestStatus.PENDING) {
      throw new ConflictException('This request has already been decided.');
    }
    if (dto.decision === RequestStatus.REJECTED && !dto.comment?.trim()) {
      throw new BadRequestException('Give a reason when rejecting a request.');
    }

    await this.dataSource.transaction(async (m) => {
      if (dto.decision === RequestStatus.APPROVED) {
        const payload = await this.validatePayload(req.type, req.payload);
        const note = `Approved change request from ${req.requestedById}`;
        switch (req.type) {
          case ChangeRequestType.NEW_KRA:
            await this.createKra(actor, { ...(payload as KraDto), changeNote: note }, m);
            break;
          case ChangeRequestType.NEW_KPI:
            await this.createKpi(actor, { ...(payload as unknown as KpiDto), changeNote: note }, m);
            break;
          case ChangeRequestType.CHANGE_KRA:
            await this.updateKra(actor, req.targetId!, { ...(payload as UpdateKraDto), changeNote: note }, m);
            break;
          case ChangeRequestType.CHANGE_KPI:
            await this.updateKpi(actor, req.targetId!, { ...(payload as unknown as UpdateKpiDto), changeNote: note }, m);
            break;
        }
      }
      await m.update(KpiChangeRequest, id, {
        status: dto.decision,
        reviewedById: actor.id,
        reviewedAt: new Date(),
        reviewComment: dto.comment?.trim() ?? null,
        updatedBy: actor.id,
      });
      await this.audit.log({
        actor,
        action: `KPI_CHANGE_REQUEST_${dto.decision}`,
        entityType: 'KpiChangeRequest',
        entityId: id,
        oldValue: { status: RequestStatus.PENDING },
        newValue: { status: dto.decision, comment: dto.comment },
        manager: m,
      });
    });
    this.cache.invalidate(CACHE.library.ns);
    await this.notifications.notify({
      userIds: [req.requestedById],
      type: NotificationType.CHANGE_REQUEST,
      title: `KRA/KPI request ${dto.decision.toLowerCase()}`,
      message:
        dto.decision === RequestStatus.APPROVED
          ? 'HR approved your library request. The definition is now available for assignment.'
          : `HR rejected your library request: ${dto.comment}`,
      link: '/manager/requests',
    });
    return this.requests.findOneOrFail({ where: { id } });
  }
}
