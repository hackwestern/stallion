/** Stands in for node:sqlite, so the demo runs the real app code in a browser. */
import start from "https://cdn.jsdelivr.net/npm/@sqlite.org/sqlite-wasm@3.55.0-build1/dist/index.mjs";

const sqlite = await start();

export class DatabaseSync {
  #db = new sqlite.oo1.DB(":memory:");
  exec(sql) {
    this.#db.exec(sql);
  }
  prepare(sql) {
    const all = (...args) => this.#db.exec({ sql, bind: args.length > 0 ? args : undefined, rowMode: "object", returnValue: "resultRows" });
    return { all, get: (...args) => all(...args)[0], run: all };
  }
  close() {
    this.#db.close();
  }
}
