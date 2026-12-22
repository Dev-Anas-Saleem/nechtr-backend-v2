import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import { CartService } from './cart.service.js';
import { MarketplaceItemsService } from './marketplace-items.service.js';
import {
  CartDto,
  CheckoutDto,
  CheckoutResultDto,
  MarketplaceBrandDto,
  MarketplaceItemDto,
  MarketplacePageDto,
  MarketplaceQueryDto,
  MarketplaceSupplierDto,
  SetCartItemDto,
} from './marketplace.dto.js';

/** Browse and order from every brand and supplier in one place. Shows the company's own prices. */
@ApiTags('marketplace')
@Controller({ path: 'marketplace', version: '1' })
export class MarketplaceController {
  constructor(
    private readonly items: MarketplaceItemsService,
    private readonly cart: CartService,
  ) {}

  @Get('items')
  @RequirePermissions('order.read')
  @ApiOperation({
    summary: 'Search everything for sale, with the offers of each supplier',
    description:
      "Fixtures and accessories at least one supplier sells. Prices are after the company's discount. Filters on supplier or stock also filter the offers shown; one item's page shows them all.",
  })
  @ApiOkResponse({ type: MarketplacePageDto })
  search(@Query() query: MarketplaceQueryDto): Promise<MarketplacePageDto> {
    return this.items.search(query);
  }

  @Get('items/:itemId')
  @RequirePermissions('order.read')
  @ApiOperation({ summary: 'One fixture or accessory with every offer, best first' })
  @ApiOkResponse({ type: MarketplaceItemDto })
  @ApiNotFoundResponse({ description: 'marketplace_item_not_found' })
  item(@Param('itemId', new ParseUUIDPipe()) itemId: string): Promise<MarketplaceItemDto> {
    return this.items.get(itemId);
  }

  @Get('brands')
  @RequirePermissions('order.read')
  @ApiOperation({ summary: 'Brands with something for sale, by name' })
  @ApiOkResponse({ type: [MarketplaceBrandDto] })
  brands(): Promise<MarketplaceBrandDto[]> {
    return this.items.brands();
  }

  @Get('suppliers')
  @RequirePermissions('order.read')
  @ApiOperation({ summary: 'Suppliers with something for sale, the ones you buy from first' })
  @ApiOkResponse({ type: [MarketplaceSupplierDto] })
  suppliers(): Promise<MarketplaceSupplierDto[]> {
    return this.items.listSuppliers();
  }

  @Get('cart')
  @RequirePermissions('order.edit')
  @ApiOperation({ summary: "Your cart at today's prices, grouped by supplier" })
  @ApiOkResponse({ type: CartDto })
  getCart(): Promise<CartDto> {
    return this.cart.get();
  }

  @Put('cart/items/:offerId')
  @RequirePermissions('order.edit')
  @ApiOperation({ summary: "Put a supplier's offer in your cart, or change how many" })
  @ApiOkResponse({ type: CartDto })
  @ApiNotFoundResponse({ description: 'offer_not_found' })
  @ApiConflictResponse({ description: 'cart_full' })
  @ApiUnprocessableEntityResponse({ description: 'offer_unavailable, quantity_not_sold' })
  setItem(
    @Param('offerId', new ParseUUIDPipe()) offerId: string,
    @Body() body: SetCartItemDto,
  ): Promise<CartDto> {
    return this.cart.setItem(offerId, body);
  }

  @Delete('cart/items/:offerId')
  @RequirePermissions('order.edit')
  @ApiOperation({ summary: 'Take an offer out of your cart' })
  @ApiOkResponse({ type: CartDto })
  removeItem(@Param('offerId', new ParseUUIDPipe()) offerId: string): Promise<CartDto> {
    return this.cart.removeItem(offerId);
  }

  @Post('cart/checkout')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('order.edit')
  @ApiOperation({
    summary: 'Turn the cart into one draft order per supplier (audited)',
    description:
      'For a project, or for shop stock without one. Nothing goes to a supplier yet: review each draft and send it with POST /v1/orders/{id}/send.',
  })
  @ApiCreatedResponse({ type: CheckoutResultDto })
  @ApiNotFoundResponse({ description: 'project_not_found' })
  @ApiConflictResponse({ description: 'version_conflict, cart_empty, cart_needs_attention' })
  checkout(@Body() body: CheckoutDto): Promise<CheckoutResultDto> {
    return this.cart.checkout(body);
  }
}
