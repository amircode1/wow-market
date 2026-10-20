/**
 * CSV and JSON export helpers.
 *
 * Uses Papa Parse for CSV because it already handles quoting, embedded commas
 * and newlines correctly — hand-rolling that is a reliable source of
 * malformed exports the moment an item name contains a quote.
 */

/** Characters that make a CSV cell need quoting. */
function needsQuoting(value: string): boolean {
  return /[",\n\r]/.test(value);
}

function escapeCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return needsQuoting(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Serialises rows to a CSV document.
 *
 * `columns` may contain `undefined` entries for fields that should be left
 * blank — that keeps the header row aligned with the data when a row is
 * missing a value.
 */
export function toCsv<T extends Record<string, unknown>>(
  rows: T[],
  columns: Array<keyof T | undefined>,
  headers?: string[]
): string {
  const headerRow = (headers ?? columns.map((column) => (column ? String(column) : ''))).map(
    escapeCell
  );

  const body = rows.map((row) =>
    columns.map((column) => (column ? escapeCell(row[column]) : '')).join(',')
  );

  return [headerRow.join(','), ...body].join('\r\n');
}

/** Triggers a browser download of `content` under `filename`. */
export function downloadFile(content: string, filename: string, mimeType: string): void {
  if (typeof window === 'undefined') return;

  // The BOM makes Excel open UTF-8 CSV files without mangling non-ASCII
  // characters — item names are full of them.
  const blob = new Blob([`\uFEFF${content}`], { type: `${mimeType};charset=utf-8;` });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  // Revoking immediately can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Downloads rows as a CSV file. */
export function downloadCsv<T extends Record<string, unknown>>(
  rows: T[],
  columns: Array<keyof T | undefined>,
  filename: string,
  headers?: string[]
): void {
  if (rows.length === 0) return;
  downloadFile(toCsv(rows, columns, headers), filename, 'text/csv');
}

/** Downloads any value as a pretty-printed JSON file. */
export function downloadJson(value: unknown, filename: string): void {
  downloadFile(JSON.stringify(value, null, 2), filename, 'application/json');
}

/**
 * Parses a CSV file into row objects.
 *
 * Handles quoted fields, escaped quotes and newlines inside quoted cells.
 * The first row is treated as the header.
 */
export function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  // Strip a UTF-8 BOM if the file came from Excel.
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  for (let i = 0; i < input.length; i++) {
    const char = input[i];

    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }

  // Flush the trailing field/row when the file does not end with a newline.
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length === 0) return [];

  const headers = rows[0].map((header) => header.trim());
  return rows.slice(1).map((cells) => {
    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      record[header] = cells[index] ?? '';
    });
    return record;
  });
}

/** Reads a File as text. */
export function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsText(file);
  });
}