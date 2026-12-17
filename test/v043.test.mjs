// v0.4.3（候補）のテスト:
//  X1 医療関係の画像は既定で元の場所に残す。移すのは medical_mode: "move" のときだけ。どちらも log.csv に残し、元の名前は書かない
//  A2 plan_id は案の中身から決まる。再起動で案は消えるが、同じ内容で作り直せば同じ plan_id、違えば別の plan_id
//  A3 scan_folder のエラーで、相対パスの書き方と実在するフォルダを案内する
//  A4 医療関係を解決しても画像が残ることを notes で知らせる
// 架空のデータだけを使う。
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { VERSION } from "../dist/server.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.resolve(here, "..");
const rec = path.join(here, "fixtures", "receipts");
const CLINIC = "架空みほん内科";
const SRC = `受信/${CLINIC}/${CLINIC}_領収書.jpg`; // フォルダ名にもファイル名にも医療機関名が入っている想定
let tmp, root, client;

const start = async () => {
  client = new Client({ name: "keiri-v043", version: "0.0.1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(pkg, "dist", "index.js"), root], stderr: "ignore" }));
};
const restart = async () => { await client.close(); await start(); };
const call = (name, args = {}) => client.callTool({ name, arguments: args });
const text = (r) => r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
const json = (r) => { assert.ok(!r.isError, text(r)); return JSON.parse(r.content[0].text); };
const at = (...p) => path.join(root, ...p);
const med = (n) => at("整理済み", "医療関係", n);
const log = () => (fs.existsSync(at("整理済み", "log.csv")) ? fs.readFileSync(at("整理済み", "log.csv"), "utf8") : "");
const pendingCsv = () => fs.readFileSync(at("整理済み", "確認待ち.csv"), "utf8");
const addMedical = async (extra = {}, p = SRC) => json(await call("pending_add", { items: [{ path: p, reason: "医療関係", date: "2026-10-25", amount: 5500, ...extra }] }));
/** 整理済み・確認待ち の中に書かれた文字とファイル名のどこにも医療機関名がない */
function assertNoClinic() {
  for (const d of ["整理済み", "確認待ち"]) {
    if (!fs.existsSync(at(d))) continue;
    for (const n of fs.readdirSync(at(d), { recursive: true })) {
      assert.ok(!n.includes(CLINIC), n);
      if (/\.(csv|txt)$/.test(n)) assert.ok(!fs.readFileSync(at(d, n), "utf8").includes(CLINIC), n);
    }
  }
}

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "keiri-v043-"));
  root = path.join(tmp, "証憑");
  fs.mkdirSync(at("受信", CLINIC), { recursive: true });
  fs.copyFileSync(path.join(rec, "receipt_006.jpeg"), at(...SRC.split("/")));
  fs.copyFileSync(path.join(rec, "IMG_0001.jpg"), at("受信", "IMG_0001.jpg"));
  fs.copyFileSync(path.join(rec, "receipt_005.jpg"), at("受信", "receipt_005.jpg"));
  await start();
});
afterEach(async () => {
  await client?.close();
  fs.rmSync(tmp, { recursive: true, force: true }); // テスト用の一時フォルダだけを片付ける
});

// ---------- 版番号 ----------
test("版番号: package.json・package-lock.json・manifest.json・サーバーが 0.4.3 でそろっている", () => {
  const ver = (f) => JSON.parse(fs.readFileSync(path.join(pkg, f), "utf8"));
  const lock = ver("package-lock.json");
  assert.deepEqual([VERSION, ver("package.json").version, ver("manifest.json").version, lock.version, lock.packages[""].version], Array(5).fill("0.4.3"));
});

// ---------- X1 ----------
test("X1: 指定なし → 元の画像は元の場所に残り、コピーが log に残る（医療機関名は書かない）", async () => {
  const before = fs.readFileSync(at(...SRC.split("/")));
  const r = await addMedical({ vendor: CLINIC });
  assert.equal(r.added[0].copied_to, "整理済み/医療関係/R0001.jpg");
  assert.equal(r.added[0].moved_to, undefined);
  assert.match(r.medical_note, /元の画像は元の場所に残っています/);
  assert.match(r.medical_note, /承認/);
  assert.deepEqual(fs.readFileSync(at(...SRC.split("/"))), before);
  assert.deepEqual(fs.readFileSync(med("R0001.jpg")), before);
  assert.match(log(), /,medical_copy,（医療関係のため元の名前は記録しません）,整理済み\/医療関係\/R0001\.jpg,ok,R0001\r\n$/);
  json(await call("question_write", {}));
  assertNoClinic();
});

test("X1: medical_mode: move → 元の画像を移し、log に残る（医療機関名は書かない）", async () => {
  const before = fs.readFileSync(at(...SRC.split("/")));
  const r = await addMedical({ medical_mode: "move" });
  assert.equal(r.added[0].moved_to, "整理済み/医療関係/R0001.jpg");
  assert.equal(r.added[0].copied_to, undefined);
  assert.ok(!fs.existsSync(at(...SRC.split("/"))));
  assert.deepEqual(fs.readFileSync(med("R0001.jpg")), before);
  assert.match(log(), /,medical_move,（医療関係のため元の名前は記録しません）,整理済み\/医療関係\/R0001\.jpg,ok,R0001\r\n$/);
  assert.match(pendingCsv(), /R0001,R0001\.jpg,2026-10-25,医療関係/);
  assertNoClinic();
});

test("X1: コピー済みの画像は二重に記録せず、承認後の move で元だけを移す（上書きしない）", async () => {
  await addMedical();
  // 元が残っていても、次の一覧で記録済みと分かる
  const scan = json(await call("scan_folder", {}));
  assert.equal(scan.files.find((f) => f.path === SRC).medical_recorded, "R0001");
  assert.ok(!("medical_recorded" in scan.files.find((f) => f.path === "受信/IMG_0001.jpg")));
  const again = await addMedical();
  assert.equal(again.added.length, 0);
  assert.match(again.warnings[0].warning, /記録済みです（R0001、状態: 確認待ち）/);
  // 「対象外」で解決したあとでも、もう一度聞かない
  json(await call("pending_resolve", { receipt_id: "R0001", status: "対象外", answer: "はい" }));
  assert.equal((await addMedical()).added.length, 0);
  // 承認を得て move
  const mv = await addMedical({ medical_mode: "move" });
  assert.equal(mv.added.length, 0);
  assert.deepEqual(mv.moved, [{ index: 0, receipt_id: "R0001", moved_to: "整理済み/医療関係/R0001_元.jpg" }]);
  assert.ok(!fs.existsSync(at(...SRC.split("/"))));
  assert.ok(fs.existsSync(med("R0001.jpg")) && fs.existsSync(med("R0001_元.jpg")));
  assert.match(log(), /medical_move,[^\r\n]*R0001_元\.jpg,ok,R0001/);
  assert.equal(json(await call("pending_list", { include_resolved: true })).count, 1);
  assertNoClinic();
});

test("X1: 1回の呼び出しに同じ画像が2つあっても1件だけ。医療関係フォルダの中の画像は動かさない", async () => {
  fs.copyFileSync(at(...SRC.split("/")), at("受信", "写し.jpg"));
  const r = json(await call("pending_add", { items: [{ path: SRC, reason: "医療関係" }, { path: "受信/写し.jpg", reason: "その他", medical: true }] }));
  assert.equal(r.added.length, 1);
  assert.match(r.warnings[0].warning, /R0001/);
  const inner = await addMedical({ medical_mode: "move" }, "整理済み/医療関係/R0001.jpg");
  assert.equal(inner.added.length, 0);
  assert.match(inner.warnings[0].warning, /既に医療関係のフォルダ/);
  assert.ok(fs.existsSync(med("R0001.jpg")));
});

test("X1: 医療関係以外の medical_mode は無視して知らせる。不正な値は受け付けない", async () => {
  const r = json(await call("pending_add", { items: [{ path: "受信/IMG_0001.jpg", reason: "科目", question: "科目は何ですか", medical_mode: "move" }] }));
  assert.equal(r.added.length, 1);
  assert.match(r.warnings[0].warning, /無視しました/);
  assert.ok(fs.existsSync(at("受信", "IMG_0001.jpg")));
  const bad = await call("pending_add", { items: [{ path: SRC, reason: "医療関係", medical_mode: "delete" }] });
  assert.equal(bad.isError, true);
  assert.ok(fs.existsSync(at(...SRC.split("/"))));
});

test("X1: log.csv に書けないときは move しても元の画像を失わず、記録もしない", async () => {
  fs.mkdirSync(at("整理済み", "log.csv"), { recursive: true }); // フォルダにして書き込めない状態を作る
  const r = await addMedical({ medical_mode: "move" });
  assert.equal(r.added.length, 0);
  assert.equal(r.errors.length, 1);
  assert.ok(fs.existsSync(at(...SRC.split("/"))));
  assert.ok(!fs.existsSync(at("整理済み", "確認待ち.csv")));
});

test("X1: 置き先に別の画像があれば上書きしない", async () => {
  fs.mkdirSync(at("整理済み", "医療関係"), { recursive: true });
  fs.writeFileSync(med("R0001.jpg"), "別の中身");
  for (const medical_mode of ["copy", "move"]) {
    const r = await addMedical({ medical_mode });
    assert.match(JSON.stringify(r.errors), /同じ名前の別のファイル/);
  }
  assert.equal(fs.readFileSync(med("R0001.jpg"), "utf8"), "別の中身");
  assert.ok(fs.existsSync(at(...SRC.split("/"))));
});

test("X1: log.csv の医療関係の記録だけでは ledger_append の証憑として認めない（v0.4.2 と同じ）", async () => {
  await addMedical();
  const r = json(await call("ledger_append", { entries: [{ date: "2026-10-25", vendor: "医療関係", amount: 5500, doc_type: "領収書", file_name: "R0001.jpg" }] }));
  assert.equal(r.appended, 0);
  assert.match(JSON.stringify(r.warnings), /見つからない/);
});

// ---------- A2 ----------
const ITEM = { path: "受信/IMG_0001.jpg", date: "2026-10-10", vendor: "架空文具店", amount: 1320, doc_type: "領収書" };
const ITEM2 = { path: "受信/receipt_005.jpg", date: "2026-10-11", vendor: "架空書店", amount: 2200, doc_type: "領収書" };
const propose = async (items) => json(await call("propose_names", { items }));

test("A2: 再起動後は作り直しを案内し、同じ内容なら同じ plan_id で実行できる（案はファイルに残さない）", async () => {
  const p = await propose([ITEM, ITEM2]);
  assert.match(p.plan_id, /^[0-9a-f]{12}$/);
  await restart();
  const lost = await call("apply_renames", { plan_id: p.plan_id });
  assert.equal(lost.isError, true);
  assert.match(text(lost), /plan_id が見つかりません/);
  assert.match(text(lost), /利用者にもう一度見せ/);
  assert.ok(!fs.existsSync(at("整理済み")), "案を保存したファイルを作らない");
  const p2 = await propose([ITEM2, ITEM]); // 並び順が違っても中身が同じなら同じ
  assert.equal(p2.plan_id, p.plan_id);
  assert.equal(json(await call("apply_renames", { plan_id: p.plan_id })).done, 2);
  const twice = await call("apply_renames", { plan_id: p.plan_id });
  assert.match(text(twice), /実行済み/);
  // 実行後に同じ内容で作り直すと、名前が _2 になるため別の plan_id
  assert.notEqual((await propose([ITEM, ITEM2])).plan_id, p.plan_id);
});

test("A2: 読み取り値・元ファイル・対象が1つでも違えば plan_id が変わり、古い plan_id では実行できない", async () => {
  const base = (await propose([ITEM])).plan_id;
  const ids = [base];
  for (const it of [{ ...ITEM, amount: 1321 }, { ...ITEM, vendor: "架空文具店2" }, { ...ITEM, invoice_no: "T0000000000001" }]) ids.push((await propose([it])).plan_id);
  ids.push((await propose([ITEM, ITEM2])).plan_id);
  await restart();
  fs.appendFileSync(at("受信", "IMG_0001.jpg"), "x");
  ids.push((await propose([ITEM])).plan_id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal((await call("apply_renames", { plan_id: base })).isError, true);
});

// ---------- A3 ----------
test("A3: scan_folder に許可フォルダ名つきのパスを渡すと、正しい書き方と実在するフォルダを案内する", async () => {
  fs.mkdirSync(at("控え"));
  const r = await call("scan_folder", { subdir: "証憑/受信" });
  assert.equal(r.isError, true);
  assert.match(text(r), /フォルダが見つかりません: 証憑\/受信/);
  assert.match(text(r), /相対パス/);
  assert.match(text(r), /「受信」を指定してください/);
  assert.match(text(r), /いまあるフォルダ: .*受信/);
  assert.match(text(r), /控え/);
  assert.ok(!text(r).includes(tmp), "絶対パスを出さない");
  assert.match(text(await call("scan_folder", { subdir: "証憑" })), /subdir を省略/);
  const other = text(await call("scan_folder", { subdir: "無い" }));
  assert.ok(!/を指定してください。/.test(other));
  assert.match(other, /いまあるフォルダ/);
  const out = text(await call("scan_folder", { subdir: "証憑/../../" }));
  assert.match(out, /許可フォルダの外/);
  assert.equal(json(await call("scan_folder", { subdir: "受信" })).folder, "受信");
});

// ---------- A4 ----------
test("A4: 医療関係を対象外・私用で解決すると、画像が残ることを notes に書く（削除はしない）", async () => {
  await addMedical();
  const r = json(await call("pending_resolve", { receipt_id: "R0001", status: "対象外", answer: "はい" }));
  assert.match(r.notes.join("\n"), /医療関係の画像が残っています: 整理済み\/医療関係\/R0001\.jpg。要らなければ利用者が自分で削除/);
  assert.match(r.notes.join("\n"), /元の場所にも残っています/);
  assert.ok(fs.existsSync(med("R0001.jpg")));
  // 医療関係でないものには付けない
  json(await call("pending_add", { items: [{ path: "受信/IMG_0001.jpg", reason: "私用の可能性", question: "事業用ですか" }] }));
  const n = json(await call("pending_resolve", { receipt_id: "R0002", status: "私用", answer: "私用です" }));
  assert.ok(!/医療関係/.test(n.notes.join("\n")));
});

test("X1 失敗したときの戻り値にも、医療機関名と元のパスを出さない", async () => {
  const add = async (items) => text(await call("pending_add", { items }));
  const base = { reason: "医療関係", date: "2026-10-25", amount: 5500 };
  // 見つからない・許可フォルダの外・日付の誤り
  for (const item of [
    { ...base, path: `受信/${CLINIC}/ない.jpg` },
    { ...base, path: `../${CLINIC}/外.jpg` },
    { ...base, path: SRC, date: "2026-13-99" },
    { ...base, path: SRC, reason: "その他", medical: true, date: "2026-13-99" },
  ]) {
    const out = await add([item]);
    assert.match(out, /errors/);
    assert.ok(!out.includes(CLINIC), out);
    assert.ok(!out.includes(root), out);
  }
  // 置き先のフォルダを作れない（同じ名前のファイルがある）
  fs.mkdirSync(at("整理済み"), { recursive: true });
  fs.writeFileSync(at("整理済み", "医療関係"), "x");
  for (const extra of [{}, { medical_mode: "move" }]) {
    const out = await add([{ ...base, path: SRC, ...extra }]);
    assert.ok(!out.includes(CLINIC), out);
    assert.ok(!out.includes(root), out);
    assert.ok(fs.existsSync(at(SRC)));
  }
});

test("X1 画像の移動・コピーに失敗しても、医療機関名と元のパスを出さない", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
  fs.mkdirSync(at("整理済み", "医療関係"), { recursive: true });
  fs.chmodSync(at("整理済み", "医療関係"), 0o500);
  try {
    for (const extra of [{}, { medical_mode: "move" }]) {
      const out = text(await call("pending_add", { items: [{ path: SRC, reason: "医療関係", ...extra }] }));
      assert.match(out, /EACCES|EPERM/);
      assert.ok(!out.includes(CLINIC), out);
      assert.ok(!out.includes(root), out);
      assert.ok(fs.existsSync(at(SRC)));
    }
  } finally {
    fs.chmodSync(at("整理済み", "医療関係"), 0o700);
  }
});

test("医療関係以外の失敗は、これまでどおり元のパスを返す", async () => {
  const out = text(await call("pending_add", { items: [{ path: "受信/ない.jpg", reason: "その他", question: "確認" }] }));
  assert.match(out, /受信\/ない\.jpg/);
});
