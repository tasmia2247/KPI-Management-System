import {
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class SaveProgressDto {
  /** Cumulative completion to date, 0–100 (not a weekly increment). */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  reportedPercent: number;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  remarks?: string;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(2000)
  decreaseExplanation?: string | null;
}

export class LinkDto {
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'Enter a full link starting with http:// or https://' },
  )
  @MaxLength(2000)
  url: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;
}
