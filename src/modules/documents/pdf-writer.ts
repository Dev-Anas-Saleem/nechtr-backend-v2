import {
  PDFDocument,
  rgb,
  StandardFonts,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from 'pdf-lib';

/** US Letter in points. */
const PAGE = { width: 612, height: 792 };
const MARGIN = 54;
const INK = rgb(0.12, 0.12, 0.14);
const QUIET = rgb(0.42, 0.42, 0.46);
const RULE = rgb(0.85, 0.85, 0.87);

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface Pt {
  x: number;
  y: number;
}

interface ShapeStyle {
  fill?: Rgb;
  fillOpacity?: number;
  stroke?: Rgb;
  strokeWidth?: number;
  dash?: number[];
}

/**
 * Draws inside a box of the page. Coordinates are points from the box's top-left corner, y down,
 * as on a screen, so plans and diagrams map straight onto it.
 */
export class PdfCanvas {
  constructor(
    private readonly page: PDFPage,
    private readonly left: number,
    private readonly top: number,
    readonly width: number,
    readonly height: number,
    private readonly fonts: { regular: PDFFont; bold: PDFFont },
    private readonly safe: (text: string, font: PDFFont) => string,
  ) {}

  /** A closed shape, or an open line with `closed` false. */
  path(points: Pt[], style: ShapeStyle, closed = true): void {
    if (points.length < 2) {
      return;
    }

    const d =
      points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${round(p.x)} ${round(p.y)}`).join(' ') +
      (closed ? ' Z' : '');

    this.page.drawSvgPath(d, {
      x: this.left,
      y: this.top,
      color: closed && style.fill ? color(style.fill) : undefined,
      opacity: style.fillOpacity,
      borderColor: style.stroke ? color(style.stroke) : undefined,
      borderWidth: style.stroke ? (style.strokeWidth ?? 1) : 0,
      borderDashArray: style.dash,
    });
  }

  circle(center: Pt, radius: number, style: ShapeStyle): void {
    this.page.drawCircle({
      x: this.left + center.x,
      y: this.top - center.y,
      size: radius,
      color: style.fill ? color(style.fill) : undefined,
      opacity: style.fillOpacity,
      borderColor: style.stroke ? color(style.stroke) : undefined,
      borderWidth: style.stroke ? (style.strokeWidth ?? 1) : 0,
    });
  }

  /** Text with its left edge (or centre) at `at.x` and its baseline at `at.y`. */
  text(
    at: Pt,
    text: string,
    options: { size?: number; bold?: boolean; color?: Rgb; center?: boolean } = {},
  ): void {
    const font = options.bold ? this.fonts.bold : this.fonts.regular;
    const size = options.size ?? 7;
    const safe = this.safe(text, font);
    const width = font.widthOfTextAtSize(safe, size);

    this.page.drawText(safe, {
      x: this.left + at.x - (options.center ? width / 2 : 0),
      y: this.top - at.y,
      size,
      font,
      color: color(options.color ?? { r: 0.12, g: 0.12, b: 0.14 }),
    });
  }

  image(image: PDFImage, at: Pt, width: number, height: number, opacity = 1): void {
    this.page.drawImage(image, {
      x: this.left + at.x,
      y: this.top - at.y - height,
      width,
      height,
      opacity,
    });
  }
}

function color(value: Rgb) {
  return rgb(value.r, value.g, value.b);
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * A small top-to-bottom layout helper over pdf-lib: headings, wrapped paragraphs, label and value
 * rows, simple tables and images, with page breaks and a footer on every page. Standard fonts
 * only, so documents render without font files; characters they can't draw become "?".
 */
export class PdfWriter {
  private page!: PDFPage;

  private y = 0;

  private constructor(
    private readonly doc: PDFDocument,
    private readonly regular: PDFFont,
    private readonly bold: PDFFont,
    private readonly accent: Rgb,
    private readonly footer: string,
  ) {
    this.addPage();
  }

  static async create(options: {
    title: string;
    footer: string;
    accent?: Rgb;
  }): Promise<PdfWriter> {
    const doc = await PDFDocument.create();

    doc.setTitle(options.title);
    doc.setProducer('Nechtr');
    doc.setCreator('Nechtr');

    return new PdfWriter(
      doc,
      await doc.embedFont(StandardFonts.Helvetica),
      await doc.embedFont(StandardFonts.HelveticaBold),
      options.accent ?? { r: 0.96, g: 0.72, b: 0 },
      options.footer,
    );
  }

  async embedImage(bytes: Uint8Array, contentType: string): Promise<PDFImage | null> {
    try {
      return contentType === 'image/png'
        ? await this.doc.embedPng(bytes)
        : await this.doc.embedJpg(bytes);
    } catch {
      // A broken or unsupported logo must not fail the document.
      return null;
    }
  }

  /** Draws an image at the top right, at most `maxWidth` by `maxHeight`, keeping its shape. */
  imageTopRight(image: PDFImage, maxWidth: number, maxHeight: number): void {
    const scale = Math.min(maxWidth / image.width, maxHeight / image.height, 1);
    const width = image.width * scale;
    const height = image.height * scale;

    this.page.drawImage(image, {
      x: PAGE.width - MARGIN - width,
      y: PAGE.height - MARGIN - height,
      width,
      height,
    });
  }

  /** Draws an image in the flow, left-aligned, at most `maxWidth` by `maxHeight`. */
  image(image: PDFImage, maxWidth: number, maxHeight: number): void {
    const scale = Math.min(maxWidth / image.width, maxHeight / image.height, 1);
    const width = image.width * scale;
    const height = image.height * scale;

    this.ensure(height + 6);
    this.y -= height;
    this.page.drawImage(image, { x: MARGIN, y: this.y, width, height });
    this.y -= 6;
  }

  /** A typed signature: the name in a large italic, on a line. */
  async signatureLine(name: string): Promise<void> {
    const font = await this.doc.embedFont(StandardFonts.TimesRomanItalic);

    this.ensure(48);
    this.y -= 34;
    this.text(name, MARGIN + 4, this.y + 6, font, 26, INK);
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: MARGIN + 260, y: this.y },
      thickness: 0.75,
      color: QUIET,
    });
    this.y -= 10;
  }

  title(text: string): void {
    this.page.drawRectangle({
      x: MARGIN,
      y: this.y - 4,
      width: 36,
      height: 4,
      color: rgb(this.accent.r, this.accent.g, this.accent.b),
    });
    this.y -= 34;
    this.lines(text, { font: this.bold, size: 22, gap: 6 });
  }

  heading(text: string): void {
    this.ensure(48);
    this.y -= 14;
    this.lines(text, { font: this.bold, size: 13, gap: 4 });
    this.page.drawLine({
      start: { x: MARGIN, y: this.y + 2 },
      end: { x: PAGE.width - MARGIN, y: this.y + 2 },
      thickness: 0.75,
      color: RULE,
    });
    this.y -= 8;
  }

  paragraph(text: string, options: { quiet?: boolean; size?: number } = {}): void {
    for (const block of text.split(/\n{2,}/)) {
      this.lines(block.replace(/\n/g, ' '), {
        font: this.regular,
        size: options.size ?? 10.5,
        color: options.quiet ? QUIET : INK,
        gap: 6,
      });
    }
  }

  /** "Label    value" rows, the value wrapped in its column. */
  fields(rows: [label: string, value: string | null | undefined][]): void {
    for (const [label, value] of rows) {
      if (!value) {
        continue;
      }

      const valueLines = this.wrap(value, this.regular, 10.5, PAGE.width - 2 * MARGIN - 120);

      this.ensure(valueLines.length * 14);
      this.text(label, MARGIN, this.y - 10.5, this.bold, 10.5, QUIET);

      for (const line of valueLines) {
        this.y -= 14;
        this.text(line, MARGIN + 120, this.y + 3.5, this.regular, 10.5, INK);
      }

      this.y -= 2;
    }
  }

  /** A table with a bold header row. `widths` are fractions of the text width. */
  table(header: string[], rows: string[][], widths: number[]): void {
    const total = PAGE.width - 2 * MARGIN;
    const xs = widths.reduce<number[]>((acc, _, i) => {
      acc.push(i === 0 ? MARGIN : acc[i - 1]! + widths[i - 1]! * total);

      return acc;
    }, []);
    const row = (cells: string[], font: PDFFont): void => {
      const wrapped = cells.map((cell, i) => this.wrap(cell, font, 9.5, widths[i]! * total - 8));
      const height = Math.max(...wrapped.map((lines) => lines.length)) * 12.5 + 6;

      this.ensure(height);

      wrapped.forEach((lines, i) =>
        lines.forEach((line, j) => this.text(line, xs[i]!, this.y - 12 - j * 12.5, font, 9.5, INK)),
      );
      this.y -= height;
      this.page.drawLine({
        start: { x: MARGIN, y: this.y + 2 },
        end: { x: PAGE.width - MARGIN, y: this.y + 2 },
        thickness: 0.5,
        color: RULE,
      });
    };

    row(header, this.bold);

    for (const cells of rows) {
      row(cells, this.regular);
    }

    this.y -= 6;
  }

  /**
   * A drawing area across the text width, `height` points tall, on a new page if it doesn't fit.
   * `draw` gets a canvas with its origin at the area's top-left corner.
   */
  drawing(height: number, draw: (canvas: PdfCanvas) => void): void {
    this.ensure(height + 6);
    draw(
      new PdfCanvas(
        this.page,
        MARGIN,
        this.y,
        PAGE.width - 2 * MARGIN,
        height,
        { regular: this.regular, bold: this.bold },
        (text, font) => this.safe(text, font),
      ),
    );
    this.y -= height + 6;
  }

  /** Room left on this page below the cursor, in points. */
  get remaining(): number {
    return this.y - (MARGIN + 18);
  }

  space(points: number): void {
    this.y -= points;
  }

  async save(): Promise<{ bytes: Uint8Array; pageCount: number }> {
    const pages = this.doc.getPages();

    pages.forEach((page, index) => {
      const label = `${this.footer}  ·  Page ${index + 1} of ${pages.length}`;

      page.drawText(this.safe(label, this.regular), {
        x: MARGIN,
        y: MARGIN / 2,
        size: 8,
        font: this.regular,
        color: QUIET,
      });
    });

    return { bytes: await this.doc.save(), pageCount: pages.length };
  }

  private lines(
    text: string,
    options: { font: PDFFont; size: number; color?: ReturnType<typeof rgb>; gap: number },
  ): void {
    const lineHeight = options.size * 1.3;

    for (const line of this.wrap(text, options.font, options.size, PAGE.width - 2 * MARGIN)) {
      this.ensure(lineHeight);
      this.y -= lineHeight;
      this.text(
        line,
        MARGIN,
        this.y + lineHeight * 0.25,
        options.font,
        options.size,
        options.color,
      );
    }

    this.y -= options.gap;
  }

  private text(text: string, x: number, y: number, font: PDFFont, size: number, color = INK): void {
    this.page.drawText(this.safe(text, font), { x, y, size, font, color });
  }

  private wrap(text: string, font: PDFFont, size: number, width: number): string[] {
    const words = this.safe(text, font).split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;

      if (font.widthOfTextAtSize(candidate, size) <= width || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }

    return current ? [...lines, current] : lines.length > 0 ? lines : [''];
  }

  /** Replaces characters the standard fonts cannot draw. */
  private safe(text: string, font: PDFFont): string {
    const supported = new Set(font.getCharacterSet());

    let out = '';

    for (const char of text) {
      out += supported.has(char.codePointAt(0)!) || char === ' ' ? char : '?';
    }

    return out;
  }

  private ensure(height: number): void {
    if (this.y - height < MARGIN + 18) {
      this.addPage();
    }
  }

  private addPage(): void {
    this.page = this.doc.addPage([PAGE.width, PAGE.height]);
    this.y = PAGE.height - MARGIN;
  }
}

/** "#F5B700" → { r, g, b } in 0..1, or undefined for anything else. */
export function parseHexColor(value: unknown): Rgb | undefined {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) {
    return undefined;
  }

  const n = Number.parseInt(value.slice(1), 16);

  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}
