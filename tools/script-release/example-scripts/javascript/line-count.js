"use strict";
// Input: {"path": "<absolute path granted read access>"} on stdin. Output: one JSON value.
const { readFileSync } = require("node:fs");

const input = JSON.parse(readFileSync(0, "utf8"));
const lines = readFileSync(input.path, "utf8").split(/\r?\n/u);
if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
process.stdout.write(
  JSON.stringify({
    lines: lines.length,
    blank: lines.filter((line) => line.trim() === "").length,
    longest: Math.max(0, ...lines.map((line) => line.length)),
  }),
);
