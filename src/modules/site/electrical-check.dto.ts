import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsOptional, IsUUID } from 'class-validator';

class ElectricalRulesDto {
  @ApiProperty({ example: 10 })
  minFixtureVoltage: number;

  @ApiProperty({ example: 15 })
  maxFixtureVoltage: number;

  @ApiProperty({ example: 80 })
  maxLoadPercent: number;
}

class FixtureVoltageDto {
  @ApiProperty({ format: 'uuid', description: 'The fixture entry on the run' })
  stopId: string;

  @ApiPropertyOptional({ nullable: true })
  label: string | null;

  @ApiProperty()
  fixtureName: string;

  @ApiProperty()
  quantity: number;

  @ApiProperty({ example: 11.42, description: 'Volts at the fixture' })
  voltage: number;

  @ApiProperty({ description: "The fixture's rating, or the company default" })
  minVoltage: number;

  @ApiProperty()
  maxVoltage: number;

  @ApiProperty({ enum: ['ok', 'low', 'high', 'unknown'], description: 'unknown: no wattage' })
  status: 'ok' | 'low' | 'high' | 'unknown';
}

class RunSuggestionDto {
  @ApiProperty({ example: 10 })
  gaugeAwg: number;

  @ApiProperty({ example: 14 })
  tapV: number;

  @ApiProperty({ example: 'Use 10 AWG cable on the 14 V tap' })
  summary: string;
}

class RunCheckDto {
  @ApiProperty({ format: 'uuid' })
  runId: string;

  @ApiProperty()
  label: string;

  @ApiProperty({ format: 'uuid' })
  transformerId: string;

  @ApiProperty()
  gaugeAwg: number;

  @ApiProperty({ description: 'The tap checked: the chosen one, else the suggested one' })
  tapV: number;

  @ApiProperty()
  tapChosen: boolean;

  @ApiProperty()
  cableFt: number;

  @ApiProperty()
  fixtureWatts: number;

  @ApiProperty()
  amps: number;

  @ApiProperty({ description: 'Drawn at the tap, wire losses included' })
  loadW: number;

  @ApiPropertyOptional({ nullable: true })
  lowestVoltage: number | null;

  @ApiProperty()
  ok: boolean;

  @ApiProperty({ type: [FixtureVoltageDto] })
  fixtures: FixtureVoltageDto[];

  @ApiPropertyOptional({ type: RunSuggestionDto, nullable: true })
  suggestion: RunSuggestionDto | null;
}

class TransformerModelDto {
  @ApiProperty({ format: 'uuid' })
  accessoryId: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  capacityW: number;
}

class TransformerCheckDto {
  @ApiProperty({ format: 'uuid' })
  transformerId: string;

  @ApiProperty()
  label: string;

  @ApiProperty()
  capacityW: number;

  @ApiProperty()
  loadW: number;

  @ApiProperty()
  loadPercent: number;

  @ApiProperty()
  ok: boolean;

  @ApiPropertyOptional({
    type: TransformerModelDto,
    nullable: true,
    description: 'The smallest catalog transformer that fits, when this one is too small',
  })
  suggestedModel: TransformerModelDto | null;
}

class IssueDto {
  @ApiProperty({ enum: ['error', 'warning'] })
  severity: 'error' | 'warning';

  @ApiProperty({ example: 'fixture_low_voltage' })
  code: string;

  @ApiProperty({ example: 'Front walk: Oak uplight gets 9.42 V (needs 10 V)' })
  message: string;

  @ApiPropertyOptional({ format: 'uuid' })
  runId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  stopId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  transformerId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  powerSourceId?: string;
}

export class ElectricalCheckDto {
  @ApiProperty({ description: 'No errors (warnings allowed)' })
  ok: boolean;

  @ApiProperty({ type: ElectricalRulesDto })
  rules: ElectricalRulesDto;

  @ApiProperty({ type: [RunCheckDto] })
  runs: RunCheckDto[];

  @ApiProperty({ type: [TransformerCheckDto] })
  transformers: TransformerCheckDto[];

  @ApiProperty({ type: [IssueDto], description: 'Errors and warnings in plain words' })
  issues: IssueDto[];
}

export class ApplySuggestionsDto {
  @ApiPropertyOptional({
    type: [String],
    description: 'Only these runs. Leave out to apply every suggestion.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  runIds?: string[];
}
