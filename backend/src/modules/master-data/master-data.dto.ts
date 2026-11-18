import { PartialType } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { EmploymentStatus } from '../../common/enums.js';

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateMsg = { message: 'Use the date format YYYY-MM-DD' };

export class DepartmentDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{2,20}$/, {
    message: 'Code must be 2–20 letters, digits, hyphens or underscores',
  })
  code: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  headEmployeeId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
export class UpdateDepartmentDto extends PartialType(DepartmentDto) {}

export class DesignationDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  title: string;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  departmentId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
export class UpdateDesignationDto extends PartialType(DesignationDto) {}

export class EmployeeDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{2,30}$/, {
    message: 'Employee code must be 2–30 letters, digits, hyphens or underscores',
  })
  employeeCode: string;

  @IsString()
  @MinLength(2)
  @MaxLength(150)
  fullName: string;

  @IsEmail()
  @MaxLength(255)
  email: string;

  @IsUUID()
  departmentId: string;

  @IsUUID()
  designationId: string;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  lineManagerId?: string | null;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  alternateReviewerId?: string | null;

  @IsEnum(EmploymentStatus)
  employmentStatus: EmploymentStatus;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @Matches(ISO_DATE, dateMsg)
  joinedOn?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  /** Date from which a department/designation/manager change applies. */
  @IsOptional()
  @Matches(ISO_DATE, dateMsg)
  effectiveFrom?: string;
}
export class UpdateEmployeeDto extends PartialType(EmployeeDto) {}

export class ResponsibilityDto {
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  description: string;

  @IsOptional()
  @Matches(ISO_DATE, dateMsg)
  effectiveFrom?: string;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @Matches(ISO_DATE, dateMsg)
  effectiveTo?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
export class UpdateResponsibilityDto extends PartialType(ResponsibilityDto) {}
