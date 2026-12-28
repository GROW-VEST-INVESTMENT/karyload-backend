const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

function walk(directory, files = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(fullPath, files);
    else if (entry.isFile() && entry.name.endsWith(".js")) files.push(fullPath);
  }
  return files;
}

for (const file of ["server.js", ...walk(path.join(__dirname, "..", "src"))]) {
  execFileSync(process.execPath, ["--check", file], { stdio: "inherit" });
}
console.log("All backend JavaScript files passed syntax checks.");
