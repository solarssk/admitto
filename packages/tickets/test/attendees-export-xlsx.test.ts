import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { SYNTHETIC_COMPANIES, SYNTHETIC_DEPARTMENTS, SYNTHETIC_PEOPLE } from "@admitto/shared/synthetic-data";
import { EXPORT_BASE_COLUMNS, type SanitizedExportRow } from "../src/attendees-export.js";
import { buildExportXlsxBuffer } from "../src/attendees-export-xlsx.js";

function row(overrides: Partial<SanitizedExportRow> = {}): SanitizedExportRow {
  return {
    check_off: "",
    name: "Ada Halvorsen",
    email: "ada@example.com",
    company: "Analytical Engines",
    department: "Math",
    ticket_type: "VIP",
    check_in_status: "not_admitted",
    admitted_at: "",
    attribute_values: [],
    ...overrides,
  };
}

describe("buildExportXlsxBuffer", () => {
  it("writes a worksheet with header, data row, and landscape page setup", async () => {
    const bytes = await buildExportXlsxBuffer([row()], [...EXPORT_BASE_COLUMNS]);
    expect(bytes.byteLength).toBeGreaterThan(100);

    const wb = new ExcelJS.Workbook();
    // exceljs accepts Buffer; Uint8Array is fine via Buffer.from
    await wb.xlsx.load(Buffer.from(bytes));
    const ws = wb.getWorksheet("Attendees");
    expect(ws).toBeDefined();
    expect(ws!.getRow(1).getCell(2).value).toBe("Name");
    expect(ws!.getRow(2).getCell(2).value).toBe("Ada Halvorsen");
    expect(ws!.getRow(2).getCell(1).alignment).toMatchObject({ horizontal: "center" });
    expect(ws!.pageSetup.orientation).toBe("landscape");
    expect(ws!.views?.[0]).toMatchObject({ state: "frozen", ySplit: 1 });
  });

  it("appends custom attribute columns after the base fields", async () => {
    const bytes = await buildExportXlsxBuffer(
      [row({ attribute_values: ["large", "red"] })],
      [...EXPORT_BASE_COLUMNS, "Size", "Color"],
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(bytes));
    const ws = wb.getWorksheet("Attendees")!;
    expect(ws.getRow(1).getCell(9).value).toBe("Size");
    expect(ws.getRow(2).getCell(9).value).toBe("large");
    expect(ws.getRow(2).getCell(10).value).toBe("red");
  });
});

describe("buildExportXlsxBuffer, whatever the shape of the names in it", () => {
  const NAME_COLUMN = 2;
  const COMPANY_COLUMN = 4;
  const DEPARTMENT_COLUMN = 5;

  async function dataRowOf(overrides: Partial<SanitizedExportRow>): Promise<ExcelJS.Row> {
    const bytes = await buildExportXlsxBuffer([row(overrides)], [...EXPORT_BASE_COLUMNS]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(bytes));
    return wb.getWorksheet("Attendees")!.getRow(2);
  }

  it.each(Object.entries(SYNTHETIC_COMPANIES))("writes a company of this shape as the text of its cell (%s)", async (_shape, company) => {
    expect((await dataRowOf({ company })).getCell(COMPANY_COLUMN).value).toBe(company);
  });

  it.each(Object.entries(SYNTHETIC_DEPARTMENTS))("writes a department of this shape as the text of its cell (%s)", async (_shape, department) => {
    expect((await dataRowOf({ department })).getCell(DEPARTMENT_COLUMN).value).toBe(department);
  });

  it.each(Object.entries(SYNTHETIC_PEOPLE))("writes the name of a guest of this shape as the text of its cell (%s)", async (_shape, person) => {
    expect((await dataRowOf({ name: person.name })).getCell(NAME_COLUMN).value).toBe(person.name);
  });
});
