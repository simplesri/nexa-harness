"use strict";
// Input: {"path": "<absolute path granted read access>"} on stdin. Output: one JSON value.
const { readFileSync, statSync } = require("node:fs");

const input = JSON.parse(readFileSync(0, "utf8"));
process.stdout.write(JSON.stringify({ bytes: statSync(input.path).size }));
