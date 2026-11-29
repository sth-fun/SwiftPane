import type { Translations } from "../../../i18n/en";
import { formatAttributes, formatBytes, formatDateTime } from "../../../lib/format";
import type {
  ColumnKey,
  DateFormatMode,
  FileEntry,
  SizeFormatMode,
} from "../../../types";

export function getCellDisplayText(
  entry: FileEntry,
  col: ColumnKey,
  dateFormat: DateFormatMode,
  sizeFormat: SizeFormatMode,
  t: Translations
): string {
  switch (col) {
    case "name":
      return entry.name;
    case "created":
      return formatDateTime(entry.createdMs, dateFormat);
    case "modified":
      return formatDateTime(entry.modifiedMs, dateFormat);
    case "accessed":
      return formatDateTime(entry.accessedMs ?? 0, dateFormat);
    case "extension":
      return entry.isDir ? "—" : entry.extension ? `.${entry.extension}` : "—";
    case "file_type":
      return entry.fileType;
    case "size":
      return entry.isDir ? "—" : formatBytes(entry.size, sizeFormat);
    case "attributes":
      return formatAttributes(entry.attributes ?? 0).short;
    case "sync_status":
      return entry.syncStatus === "cloud"
        ? t.columns.syncCloud
        : entry.syncStatus === "pinned"
        ? t.columns.syncPinned
        : entry.syncStatus === "available"
        ? t.columns.syncAvailable
        : "—";
  }
}
