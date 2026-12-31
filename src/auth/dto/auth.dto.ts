import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: 'Amma' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ example: '081234567890' })
  @IsString()
  @MinLength(8)
  @MaxLength(20)
  phone!: string;

  @ApiProperty({ example: '123456', description: '6 digit numeric PIN' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'PIN harus terdiri dari 6 digit angka.' })
  pin!: string;

  @ApiPropertyOptional({ example: 'Alma Care' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  appName?: string;

  @ApiPropertyOptional({ example: 'device-ibu-01' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  deviceId?: string;

  @ApiPropertyOptional({ example: 'iPhone Ibu' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  deviceName?: string;
}

export class LoginDto {
  @ApiProperty({ example: '081234567890' })
  @IsString()
  @MinLength(8)
  @MaxLength(20)
  phone!: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'PIN harus terdiri dari 6 digit angka.' })
  pin!: string;

  @ApiPropertyOptional({ example: 'device-ayah-01' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  deviceId?: string;

  @ApiPropertyOptional({ example: 'Android Ayah' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  deviceName?: string;
}

export class RefreshTokenDto {
  @ApiProperty()
  @IsString()
  @MinLength(20)
  refreshToken!: string;
}

export class ChangePinDto {
  @ApiProperty({ example: '123456' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'PIN lama harus terdiri dari 6 digit angka.' })
  currentPin!: string;

  @ApiProperty({ example: '654321' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'PIN baru harus terdiri dari 6 digit angka.' })
  newPin!: string;
}

export class ForgotPinRequestDto {
  @ApiProperty({ example: '081234567890' })
  @IsString()
  @MinLength(8)
  @MaxLength(20)
  phone!: string;
}

export class ForgotPinConfirmDto {
  @ApiProperty({ example: '081234567890' })
  @IsString()
  @MinLength(8)
  @MaxLength(20)
  phone!: string;

  @ApiProperty({ example: '482910' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'Kode OTP harus 6 digit angka.' })
  otp!: string;

  @ApiProperty({ example: '654321' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'PIN baru harus terdiri dari 6 digit angka.' })
  newPin!: string;
}
