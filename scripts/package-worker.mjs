import fs from "node:fs";
import { build } from "esbuild";
const files = {};
for (const file of [
  "index.html",
  "hypertrade.svg",
  ...fs.readdirSync("dist/assets").map((x) => "assets/" + x),
]) {
  const mime = file.endsWith(".js")
    ? "text/javascript"
    : file.endsWith(".css")
      ? "text/css"
      : file.endsWith(".svg")
        ? "image/svg+xml"
        : "text/html";
  files["/" + file] = [mime, fs.readFileSync("dist/" + file, "utf8")];
}
const code = `import {handleApi} from "./server/api.js"; const files=${JSON.stringify(files)};
export default {async fetch(request,env){
 const path=new URL(request.url).pathname;
 if(path.startsWith("/api/"))return handleApi(request,env.DB);
 if(request.method!=="GET" && request.method!=="HEAD")return new Response(null,{status:405});
 const asset=files[path==="/"?"/index.html":path];
 return asset?new Response(request.method==="HEAD"?null:asset[1],{headers:{"Content-Type":asset[0]+"; charset=utf-8","X-Content-Type-Options":"nosniff","Cache-Control":path.startsWith("/assets/")?"public,max-age=31536000,immutable":"no-cache"}}):new Response("Page not found",{status:404});
}};`;
await build({
  stdin: { contents: code, resolveDir: process.cwd(), sourcefile: "entry.mjs" },
  bundle: true,
  platform: "browser",
  target: "es2022",
  format: "esm",
  outfile: "dist/server/index.js",
});
fs.mkdirSync("dist/.openai", { recursive: true });
if (fs.existsSync(".openai/hosting.json"))
  fs.copyFileSync(".openai/hosting.json", "dist/.openai/hosting.json");
fs.cpSync("drizzle", "dist/.openai/drizzle", { recursive: true });
