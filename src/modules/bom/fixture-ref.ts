import type { FixtureWithBrand } from '../catalog/catalog.service.js';
import type { FixtureRefDto } from './bom.dto.js';

export function toFixtureRef(fixture: FixtureWithBrand): FixtureRefDto {
  return {
    id: fixture.id,
    brandName: fixture.brandName,
    model: fixture.model,
    name: fixture.name,
    fixtureType: fixture.fixtureType,
    wattage: fixture.wattage,
    active: fixture.active,
  };
}
