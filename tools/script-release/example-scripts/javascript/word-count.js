"use strict";
// Input: {"path": "<absolute path granted read access>"} on stdin. Output: one JSON value.
const { readFileSync } = require("node:fs");

const input = JSON.parse(readFileSync(0, "utf8"));
const text = readFileSync(input.path, "utf8");
const words = text.split(/\s+/u).filter((word) => word.length > 0).length;
process.stdout.write(JSON.stringify({ words }));
