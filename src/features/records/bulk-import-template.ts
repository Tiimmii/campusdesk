import Excel from "exceljs";

import { GENDER_OPTIONS } from "@/features/records/constants";
import type { StudentAccountRequirement } from "@/features/records/student-account-policy";

// Deliberately no "server-only" guard (unlike bulk-import-template-actions.ts,
// which does query Supabase) - this module is a pure, dependency-free
// workbook builder, the same category as student-account-policy.ts, and
// being importable from a plain test runner is what lets tests/unit/
// bulk-import-template.test.mjs execute it directly and inspect the real
// generated workbook instead of only grepping source tokens.

// Pure workbook builders - every value written here is passed in by the
// caller (already fetched live from the tenant's own catalog), so this
// module never talks to Supabase itself. Keeps "what data populates the
// dropdowns" (the Server Action) separate from "how an .xlsx with dropdown
// validation is assembled" (here), mirroring how query logic and consumers
// are split apart everywhere else in this feature area.

type RoleOption = { id: string; slug: string; display_name: string };
type NamedOption = { id: string; name: string };

const LIST_SHEET_NAME = "Lists";

// Brand teal (matches AuthShell/NextTopLoader elsewhere in this app) - ARGB
// requires an explicit alpha channel, hence the leading "FF".
const HEADER_FILL_ARGB = "FF115E59";
const HEADER_FONT_ARGB = "FFFFFFFF";
const BORDER_ARGB = "FFD9D9D9";
const DATE_FORMAT = "yyyy-mm-dd";
// A generous lower bound (no living person was born before this) rather
// than anything domain-specific - the goal is to catch fat-finger entries
// (typos, wrong-field pastes), not to encode a real age policy here.
// Built with Date.UTC, not `new Date(1900, 0, 1)` - the local-timezone
// constructor hits real historical-offset quirks for pre-1970 dates in many
// IANA zones (Local Mean Time before that zone's standardization date often
// wasn't a whole-hour offset), which silently shifted this by several
// minutes and produced a validation bound that wasn't actually midnight.
const EARLIEST_PLAUSIBLE_DATE = new Date(Date.UTC(1900, 0, 1));

function todayAtUtcMidnight() {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

// Excel's inline list-validation formula has a ~255-character limit that
// silently truncates for a long catalog - every dropdown here is backed by
// a formula range on a hidden reference sheet instead of an inline
// comma-separated list, so this holds regardless of how many roles/
// departments/levels a tenant has.
function addListSheet(workbook: Excel.Workbook) {
  return workbook.addWorksheet(LIST_SHEET_NAME, { state: "veryHidden" });
}

// exceljs 4.x has no worksheet-level `dataValidations.add(range, ...)` API
// (that only exists in a later major version) - per-cell assignment is the
// real public API for this installed version, so this applies the same
// validation object to every cell in the target column/row range.
function applyListValidation(
  worksheet: Excel.Worksheet,
  column: number,
  fromRow: number,
  toRow: number,
  formulaRange: string,
) {
  for (let row = fromRow; row <= toRow; row += 1) {
    worksheet.getCell(row, column).dataValidation = {
      type: "list",
      allowBlank: true,
      showErrorMessage: true,
      errorTitle: "Invalid selection",
      error: "Choose a value from the dropdown list.",
      formulae: [formulaRange],
    };
  }
}

// Columns are declared as an ordered array (`sheet.columns` / `columns`),
// not a fixed layout - deriving each validated column's 1-based index from
// its declared `key` keeps validation attached to the right column if a
// future change reorders or conditionally includes/excludes columns, rather
// than relying on hand-counted positional literals that silently drift.
function columnIndexOf(
  columns: ReadonlyArray<{ key?: string }>,
  key: string,
): number {
  const index = columns.findIndex((column) => column.key === key);
  if (index === -1) {
    throw new Error(`Column "${key}" not found in template columns.`);
  }
  return index + 1;
}

// Excel stores a genuine date entry as a serial number with a display
// format, not as freeform text - so constraining a column to `type: "date"`
// plus a fixed display numFmt (set on the column definition, see each
// builder below) is what actually keeps every row's date looking the same
// regardless of how a given user's Excel locale/typing habit would
// otherwise render it (mm/dd/yyyy vs dd/mm/yyyy vs dd-mmm-yy, etc.) - typing
// a recognizable date into a cell with this validation snaps its stored
// value to a real date, then numFmt controls how it's displayed. This also
// means the value round-trips correctly through the bulk-import parser's
// own cellText(), which already special-cases `value instanceof Date` and
// formats it back out as YYYY-MM-DD - this was already true before this
// change, just never actually exercised because nothing constrained the
// column to real dates in the first place.
function applyDateValidation(
  worksheet: Excel.Worksheet,
  column: number,
  fromRow: number,
  toRow: number,
) {
  const formulae = [EARLIEST_PLAUSIBLE_DATE, todayAtUtcMidnight()];
  for (let row = fromRow; row <= toRow; row += 1) {
    worksheet.getCell(row, column).dataValidation = {
      type: "date",
      operator: "between",
      allowBlank: true,
      showErrorMessage: true,
      errorTitle: "Invalid date",
      error: "Enter a real date (use the cell's date picker or YYYY-MM-DD).",
      formulae,
    };
  }
}

// A column's `numFmt` (set via the column-definition object passed to
// `sheet.columns = [...]`) only propagates to cells that already exist at
// that point (exceljs's Column#numFmt setter walks eachCell(), which is
// empty for a blank template with no sample rows written) - confirmed by
// writing a template, reloading it with exceljs, and finding numFmt back
// as undefined on every data-row cell despite being set on the column
// config. Applying it explicitly per cell, the same loop shape already
// used for validation above, is what actually makes it survive a write.
function applyDateFormat(
  worksheet: Excel.Worksheet,
  column: number,
  fromRow: number,
  toRow: number,
) {
  for (let row = fromRow; row <= toRow; row += 1) {
    worksheet.getCell(row, column).numFmt = DATE_FORMAT;
  }
}

// Bold, filled, white-on-teal header row (matches this app's brand color
// elsewhere) plus a frozen top row, so a long sheet still shows column
// names while scrolling - the two things that make it obvious at a glance
// which row is instructions vs. which rows are for data.
function styleHeaderRow(worksheet: Excel.Worksheet, columnCount: number) {
  const headerRow = worksheet.getRow(1);
  headerRow.height = 20;
  for (let column = 1; column <= columnCount; column += 1) {
    const cell = headerRow.getCell(column);
    cell.font = { bold: true, color: { argb: HEADER_FONT_ARGB } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: HEADER_FILL_ARGB },
    };
    cell.alignment = { vertical: "middle" };
  }
  worksheet.views = [{ state: "frozen", ySplit: 1 }];
}

// A light border grid around the fillable data area - the visual cue for
// "this is where you type," distinct from the colored header above it and
// the hidden Lists reference sheet the dropdowns pull from.
function applyDataAreaBorders(
  worksheet: Excel.Worksheet,
  columnCount: number,
  fromRow: number,
  toRow: number,
) {
  const border: Partial<Excel.Border> = {
    style: "thin",
    color: { argb: BORDER_ARGB },
  };
  for (let row = fromRow; row <= toRow; row += 1) {
    for (let column = 1; column <= columnCount; column += 1) {
      worksheet.getCell(row, column).border = {
        top: border,
        left: border,
        bottom: border,
        right: border,
      };
    }
  }
}

async function toBase64(workbook: Excel.Workbook): Promise<string> {
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer).toString("base64");
}

export async function buildStaffImportTemplate(
  roleOptions: RoleOption[],
  maxRows: number,
): Promise<string> {
  const workbook = new Excel.Workbook();

  // "Staff" must stay the first sheet added - a re-uploaded, unmodified
  // template needs to resolve to the same worksheet the bulk-import parser
  // reads (worksheets[0]), matching every other generated fixture in this
  // codebase.
  const sheet = workbook.addWorksheet("Staff");
  sheet.columns = [
    { header: "email", key: "email", width: 32 },
    { header: "displayName", key: "displayName", width: 26 },
    { header: "role", key: "role", width: 24 },
  ];
  const columnCount = sheet.columns.length;
  styleHeaderRow(sheet, columnCount);
  applyDataAreaBorders(sheet, columnCount, 2, maxRows + 1);

  if (roleOptions.length > 0) {
    const lists = addListSheet(workbook);
    lists.getColumn(1).values = [
      "Role",
      ...roleOptions.map((role) => role.display_name),
    ];
    const roleColumn = columnIndexOf(sheet.columns, "role");
    applyListValidation(
      sheet,
      roleColumn,
      2,
      maxRows + 1,
      `${LIST_SHEET_NAME}!$A$2:$A$${roleOptions.length + 1}`,
    );
  }

  return toBase64(workbook);
}

export async function buildStudentImportTemplate(
  options: {
    academicLevelOptions: NamedOption[];
    departmentOptions: NamedOption[];
    accountRequirement: StudentAccountRequirement;
  },
  maxRows: number,
): Promise<string> {
  const workbook = new Excel.Workbook();
  const sheet = workbook.addWorksheet("Students");

  // disabled: account columns would do nothing if filled in - omit both.
  // required: every row gets an account regardless of requestAccount, so
  // that column is moot - keep only accountEmail (effectively mandatory).
  // optional: keep both, matching the create-student form's own fields.
  const includeRequestAccountColumn = options.accountRequirement === "optional";
  const includeAccountEmailColumn = options.accountRequirement !== "disabled";

  const columns: Partial<Excel.Column>[] = [
    { header: "firstName", key: "firstName", width: 20 },
    { header: "lastName", key: "lastName", width: 20 },
    { header: "admissionNumber", key: "admissionNumber", width: 20 },
    {
      header: "dateOfBirth",
      key: "dateOfBirth",
      width: 16,
      numFmt: DATE_FORMAT,
    },
    { header: "gender", key: "gender", width: 12 },
    { header: "academicLevel", key: "academicLevel", width: 22 },
    { header: "department", key: "department", width: 22 },
  ];
  if (includeRequestAccountColumn) {
    columns.push({
      header: "requestAccount",
      key: "requestAccount",
      width: 16,
    });
  }
  if (includeAccountEmailColumn) {
    columns.push({ header: "accountEmail", key: "accountEmail", width: 32 });
  }
  sheet.columns = columns;
  const columnCount = columns.length;
  styleHeaderRow(sheet, columnCount);
  applyDataAreaBorders(sheet, columnCount, 2, maxRows + 1);

  const lists = addListSheet(workbook);
  const lastRow = maxRows + 1;

  const dateOfBirthColumn = columnIndexOf(columns, "dateOfBirth");
  applyDateValidation(sheet, dateOfBirthColumn, 2, lastRow);
  applyDateFormat(sheet, dateOfBirthColumn, 2, lastRow);

  // Gender is a fixed list (GENDER_OPTIONS), not a live query.
  lists.getColumn(1).values = ["Gender", ...GENDER_OPTIONS];
  const genderColumn = columnIndexOf(columns, "gender");
  applyListValidation(
    sheet,
    genderColumn,
    2,
    lastRow,
    `${LIST_SHEET_NAME}!$A$2:$A$${GENDER_OPTIONS.length + 1}`,
  );

  if (options.academicLevelOptions.length > 0) {
    lists.getColumn(2).values = [
      "AcademicLevel",
      ...options.academicLevelOptions.map((level) => level.name),
    ];
    const academicLevelColumn = columnIndexOf(columns, "academicLevel");
    applyListValidation(
      sheet,
      academicLevelColumn,
      2,
      lastRow,
      `${LIST_SHEET_NAME}!$B$2:$B$${options.academicLevelOptions.length + 1}`,
    );
  }

  if (options.departmentOptions.length > 0) {
    lists.getColumn(3).values = [
      "Department",
      ...options.departmentOptions.map((department) => department.name),
    ];
    const departmentColumn = columnIndexOf(columns, "department");
    applyListValidation(
      sheet,
      departmentColumn,
      2,
      lastRow,
      `${LIST_SHEET_NAME}!$C$2:$C$${options.departmentOptions.length + 1}`,
    );
  }

  return toBase64(workbook);
}

// Prospect has no catalog-backed fields today - no dropdowns, no hidden
// Lists sheet. Still generated on demand (not a static file) so the header
// stays uniform with the other two domains if it ever changes, rather than
// special-casing Prospect as the one static exception. maxRows is still
// needed now (unlike the first pass of this module) - dateOfBirth's date
// validation and the header/border styling below both need a bounded row
// range to apply to, even though there's no dropdown list to size.
export async function buildProspectImportTemplate(
  maxRows: number,
): Promise<string> {
  const workbook = new Excel.Workbook();
  const sheet = workbook.addWorksheet("Prospects");
  sheet.columns = [
    { header: "firstName", key: "firstName", width: 20 },
    { header: "lastName", key: "lastName", width: 20 },
    { header: "email", key: "email", width: 32 },
    { header: "phone", key: "phone", width: 18 },
    {
      header: "dateOfBirth",
      key: "dateOfBirth",
      width: 16,
      numFmt: DATE_FORMAT,
    },
  ];
  const columnCount = sheet.columns.length;
  styleHeaderRow(sheet, columnCount);
  applyDataAreaBorders(sheet, columnCount, 2, maxRows + 1);
  const dateOfBirthColumn = columnIndexOf(sheet.columns, "dateOfBirth");
  applyDateValidation(sheet, dateOfBirthColumn, 2, maxRows + 1);
  applyDateFormat(sheet, dateOfBirthColumn, 2, maxRows + 1);

  return toBase64(workbook);
}
