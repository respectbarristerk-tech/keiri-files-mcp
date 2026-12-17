// v0.4.3: 医療関係の画像の取り扱い。
// - 既定は copy（元の画像は元の場所に残す）。move は利用者の承認を得たときだけ呼び出し側が指定する
// - どちらも 整理済み/log.csv に残す。元のファイル名・フォルダ名には医療機関名が入りうるので書かない
// - 元が残るので、同じ画像をもう一度記録しないよう「中身が同じか」で照合する（元の名前を記録に残さないため）
// 上書きなし・削除なし。
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { Config } from "./config.js";
import { readCsv } from "./csv.js";
import { isInside, resolveSafe } from "./pathguard.js";

export const MEDICAL_DIR_NAME = "医療関係";
export const PENDING_FILE_NAME = "確認待ち.csv";
export const MEDICAL_MODES = ["copy", "move"] as const;
export type MedicalMode = (typeof MEDICAL_MODES)[number];
/** log.csv の「元ファイル」に書く固定の文（元の名前は書かない） */
export const MEDICAL_LOG_SOURCE = "（医療関係のため元の名前は記録しません）";
export const MEDICAL_LOG_MODES: Record<MedicalMode, string> = { copy: "medical_copy", move: "medical_move" };

export function medicalDir(cfg: Config): string {
  return resolveSafe(cfg, path.join(cfg.outDir, MEDICAL_DIR_NAME));
}

const hashOf = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
export function sameContent(a: string, b: string): boolean {
  return fs.statSync(a).size === fs.statSync(b).size && hashOf(a) === hashOf(b);
}

/** 確認待ち.csv に記録済みの医療関係の画像と中身が同じなら、その receipt_id を返す関数を作る */
export function medicalMatcher(cfg: Config): (real: string) => string | undefined {
  const dir = medicalDir(cfg);
  const bySize = new Map<number, Array<{ id: string; file: string; hash?: string }>>();
  if (fs.existsSync(dir)) {
    const known = new Set(readCsv(resolveSafe(cfg, path.join(cfg.outDir, PENDING_FILE_NAME))).map((r) => r[0]));
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const id = /^(R\d+)[._]/.exec(e.name)?.[1];
      if (!e.isFile() || !id || !known.has(id)) continue;
      const file = path.join(dir, e.name);
      const size = fs.statSync(file).size;
      bySize.set(size, [...(bySize.get(size) ?? []), { id, file }]);
    }
  }
  return (real) => {
    if (bySize.size === 0 || isInside(real, dir)) return undefined;
    try {
      const cands = bySize.get(fs.statSync(real).size);
      if (!cands) return undefined;
      const h = hashOf(real);
      return cands.find((c) => (c.hash ??= hashOf(c.file)) === h)?.id;
    } catch {
      return undefined; // 読めないときは「記録済み」と決めつけない
    }
  };
}

/** 記録先の CSV に書けるかを先に確かめる（Excel で開いたままだと、画像だけ動いて記録が残らないため） */
export function assertWritable(files: string[]): void {
  for (const f of files) {
    if (!fs.existsSync(f)) continue;
    try {
      fs.closeSync(fs.openSync(f, "r+"));
    } catch {
      throw new Error(`${path.basename(f)} に書き込めません（Excel などで開いていれば閉じてください）。画像はそのままです`);
    }
  }
}
