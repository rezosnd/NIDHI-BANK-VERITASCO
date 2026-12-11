const fs = require("fs");
const path = require("path");

function walk(dir) {
    const files = fs.readdirSync(dir);

    for (const file of files) {
        const full = path.join(dir, file);
        const stat = fs.statSync(full);

        if (stat.isDirectory()) {
            if (!["node_modules", ".git", "dist"].includes(file)) {
                walk(full);
            }
            continue;
        }

        if (!/\.(js|jsx|ts|tsx)$/.test(file)) continue;

        let content = fs.readFileSync(full, "utf8");

        if (!content.includes("API_URL")) continue;
        if (content.includes("import API_URL")) continue;

        const relativeDepth =
            path.relative(path.dirname(full), "src").split(path.sep).length - 1;

        let importPath;

        if (relativeDepth <= 0) {
            importPath = "./config";
        } else {
            importPath = "../".repeat(relativeDepth) + "config";
        }

        content =
            `import API_URL from '${importPath}';\n` + content;

        fs.writeFileSync(full, content, "utf8");

        console.log("Fixed:", full);
    }
}

walk("./src");

console.log("Done!");