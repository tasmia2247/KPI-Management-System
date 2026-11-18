import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';
import { SettingsService } from '../settings/settings.service.js';

/** Extension → accepted MIME types and (where one exists) file signature. */
const FILE_TYPES: Record<string, { mimes: string[]; magic?: number[][] }> = {
  pdf: { mimes: ['application/pdf'], magic: [[0x25, 0x50, 0x44, 0x46]] },
  png: { mimes: ['image/png'], magic: [[0x89, 0x50, 0x4e, 0x47]] },
  jpg: { mimes: ['image/jpeg'], magic: [[0xff, 0xd8, 0xff]] },
  jpeg: { mimes: ['image/jpeg'], magic: [[0xff, 0xd8, 0xff]] },
  docx: {
    mimes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    magic: [[0x50, 0x4b, 0x03, 0x04]],
  },
  xlsx: {
    mimes: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    magic: [[0x50, 0x4b, 0x03, 0x04]],
  },
  pptx: {
    mimes: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    magic: [[0x50, 0x4b, 0x03, 0x04]],
  },
  csv: { mimes: ['text/csv', 'application/vnd.ms-excel', 'text/plain'] },
  txt: { mimes: ['text/plain'] },
};

export interface StoredFile {
  storageKey: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  checksum: string;
}

/**
 * Protected evidence storage on a server disk volume. Files are addressed by
 * an opaque key and are only ever served through the authorised download
 * endpoint — there are no public URLs (NFR-15, §12.2).
 *
 * To move to S3-compatible storage later, re-implement `save`, `open` and
 * `remove` over the object store; callers only deal in storage keys.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly root = path.resolve(env.uploadDir);

  constructor(private readonly settings: SettingsService) {}

  async validate(file: { originalname: string; mimetype: string; size: number; buffer: Buffer }) {
    const allowed = await this.settings.get('upload.allowedExtensions');
    const maxMb = await this.settings.get('upload.maxFileSizeMb');
    const ext = path.extname(file.originalname).slice(1).toLowerCase();
    const spec = FILE_TYPES[ext];
    if (!ext || !allowed.includes(ext) || !spec) {
      throw new BadRequestException(
        `This file type is not allowed. Allowed types: ${allowed.join(', ')}.`,
      );
    }
    if (file.size === 0) throw new BadRequestException('The file is empty.');
    if (file.size > maxMb * 1024 * 1024) {
      throw new BadRequestException(`The file is larger than the ${maxMb} MB limit.`);
    }
    if (!spec.mimes.includes(file.mimetype)) {
      throw new BadRequestException(
        `The file content type (${file.mimetype}) does not match its .${ext} extension.`,
      );
    }
    if (
      spec.magic &&
      !spec.magic.some((sig) => sig.every((byte, i) => file.buffer[i] === byte))
    ) {
      throw new BadRequestException(
        `The file does not look like a valid .${ext} file.`,
      );
    }
    return { ext, mimeType: spec.mimes[0] };
  }

  async save(file: { originalname: string; mimetype: string; size: number; buffer: Buffer }): Promise<StoredFile> {
    const { ext, mimeType } = await this.validate(file);
    const now = new Date();
    const storageKey = [
      now.getUTCFullYear(),
      String(now.getUTCMonth() + 1).padStart(2, '0'),
      `${randomUUID()}.${ext}`,
    ].join('/');
    const target = this.resolve(storageKey);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, file.buffer, { flag: 'wx' });
    return {
      storageKey,
      // Keep only the base name; strip characters unsafe in headers.
      name: path.basename(file.originalname).replace(/[^\w.\- ()]/g, '_').slice(0, 200),
      mimeType,
      sizeBytes: file.size,
      checksum: createHash('sha256').update(file.buffer).digest('hex'),
    };
  }

  async open(storageKey: string): Promise<ReadStream> {
    const target = this.resolve(storageKey);
    await stat(target);
    return createReadStream(target);
  }

  async remove(storageKey: string): Promise<void> {
    try {
      await unlink(this.resolve(storageKey));
    } catch (err) {
      this.logger.warn(`Could not remove ${storageKey}: ${(err as Error).message}`);
    }
  }

  /** Maps a key to a path, refusing anything that escapes the storage root. */
  private resolve(storageKey: string): string {
    const target = path.resolve(this.root, storageKey);
    if (!target.startsWith(this.root + path.sep)) {
      throw new BadRequestException('Invalid storage key.');
    }
    return target;
  }

  /** Used by the health endpoint to confirm the volume is writable. */
  async check(): Promise<boolean> {
    try {
      await mkdir(this.root, { recursive: true });
      const probe = path.join(this.root, `.probe-${randomUUID()}`);
      await writeFile(probe, '');
      await unlink(probe);
      return true;
    } catch {
      return false;
    }
  }
}
