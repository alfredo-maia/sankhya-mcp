import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

export class LinkWhatsappDto {
  @IsString() @MaxLength(30) phone!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsUUID('all', { each: true })
  clientIds!: string[];
}

export class ReportStatusDto {
  @IsString() @MaxLength(64) @Matches(/^snkia-[a-z0-9-]+$/) instance!: string;
  @IsOptional() @IsIn(['pending', 'connected', 'disconnected']) status?: 'pending' | 'connected' | 'disconnected';
  @IsOptional() @IsBoolean() messageAt?: boolean;
}
