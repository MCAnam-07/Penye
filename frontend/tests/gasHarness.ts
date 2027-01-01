import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import type { ApiResponse } from '@/types/models';

class MockRange {
  private sheet: MockSheet;
  private row: number;
  private col: number;
  private numRows: number;
  private numCols: number;

  constructor(sheet: MockSheet, row: number, col: number, numRows: number, numCols: number) {
    this.sheet = sheet;
    this.row = row;
    this.col = col;
    this.numRows = numRows;
    this.numCols = numCols;
  }

  getValues(): unknown[][] {
    const out: unknown[][] = [];
    for (let r = 0; r < this.numRows; r++) {
      const rowArr = this.sheet.grid[this.row - 1 + r] || [];
      const line: unknown[] = [];
      for (let c = 0; c < this.numCols; c++) {
        const val = rowArr[this.col - 1 + c];
        line.push(val === undefined ? '' : val);
      }
      out.push(line);
    }
    return out;
  }

  setValues(values: unknown[][]): MockRange {
    for (let r = 0; r < values.length; r++) {
      const targetRow = this.row - 1 + r;
      while (this.sheet.grid.length <= targetRow) {
        this.sheet.grid.push([]);
      }
      for (let c = 0; c < values[r].length; c++) {
        const targetCol = this.col - 1 + c;
        while (this.sheet.grid[targetRow].length <= targetCol) {
          this.sheet.grid[targetRow].push('');
        }
        this.sheet.grid[targetRow][targetCol] = values[r][c];
      }
    }
    return this;
  }

  setFontWeight(): MockRange {
    return this;
  }
  setBackground(): MockRange {
    return this;
  }
  setFontColor(): MockRange {
    return this;
  }
}

class MockSheet {
  name: string;
  grid: unknown[][] = [];
  frozenRows = 0;

  constructor(name: string) {
    this.name = name;
  }

  getName(): string {
    return this.name;
  }

  getLastRow(): number {
    return this.grid.length;
  }

  getLastColumn(): number {
    let max = 0;
    for (const row of this.grid) {
      if (row.length > max) max = row.length;
    }
    return max;
  }

  getRange(row: number, col: number, numRows = 1, numCols = 1): MockRange {
    return new MockRange(this, row, col, numRows, numCols);
  }

  appendRow(values: unknown[]): void {
    this.grid.push(values.map((v) => (v === undefined ? '' : v)));
  }

  clearContents(): void {
    this.grid = [];
  }

  setFrozenRows(n: number): void {
    this.frozenRows = n;
  }
}

class MockSpreadsheet {
  id: string;
  name: string;
  sheets = new Map<string, MockSheet>();

  constructor(id: string, name: string) {
    this.id = id;
    this.name = name;
  }

  getName(): string {
    return this.name;
  }

  getSheetByName(name: string): MockSheet | null {
    return this.sheets.get(name) || null;
  }

  insertSheet(name: string): MockSheet {
    const sh = new MockSheet(name);
    this.sheets.set(name, sh);
    return sh;
  }
}

export interface GasRuntime {
  context: Record<string, unknown>;
  spreadsheets: Map<string, MockSpreadsheet>;
  properties: Map<string, string>;
  setActiveUserEmail: (email: string) => void;
  setSpreadsheetFailure: (shouldFail: boolean) => void;
  call: <T = unknown>(fnName: string, ...args: unknown[]) => ApiResponse<T>;
  getSheetRows: (spreadsheetId: string, sheetName: string) => unknown[][];
}

const BACKEND_FILES_ORDER = [
  'Config.gs',
  'Utility.gs',
  'Database.gs',
  'AuthService.gs',
  'StockService.gs',
  'CostumeService.gs',
  'BorrowingService.gs',
  'ReturnService.gs',
  'MaintenanceService.gs',
  'SyncService.gs',
  'ReportService.gs',
  'Code.gs',
];

/**
 * Loads ALL real backend/*.gs files into an isolated V8 VM sandbox
 * with faithful Google Apps Script SpreadsheetApp, LockService, Session,
 * PropertiesService, and Utilities implementations.
 */
export function createGasRuntime(options?: {
  spreadsheetId?: string;
  spreadsheetName?: string;
  activeUserEmail?: string;
}): GasRuntime {
  const spreadsheets = new Map<string, MockSpreadsheet>();
  const properties = new Map<string, string>();
  let activeEmail = options?.activeUserEmail ?? 'admin@penye.test';
  let forceSpreadsheetFail = false;

  const ssId = options?.spreadsheetId ?? 'test-spreadsheet-penye-001';
  spreadsheets.set(ssId, new MockSpreadsheet(ssId, options?.spreadsheetName ?? 'Penye Test DB'));
  properties.set('SPREADSHEET_ID', ssId);

  const lockState = { locked: false };

  const sandbox: Record<string, unknown> = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    Set,
    Map,
    parseInt,
    parseFloat,
    isNaN,
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      formatDate: (date: Date, _tz: string, fmt: string) => {
        if (fmt === 'yyyy-MM-dd') {
          return date.toISOString().slice(0, 10);
        }
        return date.toISOString();
      },
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key: string) => properties.get(key) ?? null,
        setProperty: (key: string, val: string) => {
          properties.set(key, String(val));
        },
        deleteProperty: (key: string) => {
          properties.delete(key);
        },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => {
          if (lockState.locked) return false;
          lockState.locked = true;
          return true;
        },
        releaseLock: () => {
          lockState.locked = false;
        },
      }),
    },
    Session: {
      getActiveUser: () => ({
        getEmail: () => activeEmail,
      }),
    },
    SpreadsheetApp: {
      openById: (id: string) => {
        if (forceSpreadsheetFail) {
          throw new Error('Spreadsheet cannot be accessed (simulated outage)');
        }
        const ss = spreadsheets.get(id);
        if (!ss) {
          throw new Error(`Spreadsheet with ID ${id} not found`);
        }
        return ss;
      },
    },
  };

  const vmContext = vm.createContext(sandbox);
  const backendDir = path.resolve(__dirname, '../../backend');

  for (const filename of BACKEND_FILES_ORDER) {
    const filePath = path.join(backendDir, filename);
    const code = fs.readFileSync(filePath, 'utf-8');
    vm.runInContext(code, vmContext, { filename });
  }

  return {
    context: sandbox,
    spreadsheets,
    properties,
    setActiveUserEmail: (email: string) => {
      activeEmail = email;
    },
    setSpreadsheetFailure: (shouldFail: boolean) => {
      forceSpreadsheetFail = shouldFail;
    },
    call: <T = unknown>(fnName: string, ...args: unknown[]): ApiResponse<T> => {
      const fn = sandbox[fnName];
      if (typeof fn !== 'function') {
        throw new Error(`Backend function "${fnName}" is not defined in backend/*.gs`);
      }
      return (fn as (...a: unknown[]) => ApiResponse<T>)(...args);
    },
    getSheetRows: (id: string, sheetName: string) => {
      const ss = spreadsheets.get(id);
      const sheet = ss?.getSheetByName(sheetName);
      return sheet ? sheet.grid : [];
    },
  };
}
