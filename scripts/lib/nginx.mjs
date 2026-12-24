// The public half of production on this machine: the image's own nginx config
// over dist/, with the creator's data and media linked in exactly as the two
// pods share one volume.
import { spawn, execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const NIX = "nix --extra-experimental-features nix-command --extra-experimental-features flakes";
const quiet = { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };

// $NGINX, else whatever is on the PATH, else nix. Looked for once.
let found = process.env.NGINX;
function find() {
  if (found) return found;
  try { return (found = execSync("command -v nginx", quiet).trim()); } catch { /* not installed */ }
  return (found = path.join(execSync(`${NIX} build nixpkgs#nginx --no-link --print-out-paths`, quiet).trim().split("\n").pop(), "bin/nginx"));
}

export async function serveLikeProduction({ dir, dataDir, port, creator, config = null }) {
  const bin = find(), url = `http://127.0.0.1:${port}`;
  const mime = [path.join(bin, "../../conf/mime.types"), "/etc/nginx/mime.types"].find(existsSync);
  const at = (...p) => path.join(dir, ...p);
  rmSync(dir, { recursive: true, force: true });
  for (const d of ["conf", "logs", "tmp", "docroot"]) mkdirSync(at(d), { recursive: true });
  for (const f of readdirSync(path.join(ROOT, "dist"))) if (!["data", "media"].includes(f)) symlinkSync(path.join(ROOT, "dist", f), at("docroot", f));
  for (const d of ["data", "media"]) symlinkSync(path.join(dataDir, d), at("docroot", d));
  if (config) writeFileSync(at("docroot/config.json"), JSON.stringify(config));
  writeFileSync(at("conf/security-headers.conf"), readFileSync(path.join(ROOT, "nginx/security-headers.conf")));
  writeFileSync(at("conf/default.conf"), readFileSync(path.join(ROOT, "nginx/default.conf"), "utf8")
    .replaceAll("/etc/nginx/security-headers.conf", at("conf/security-headers.conf"))
    .replace("root /usr/share/nginx/html;", `root ${at("docroot")};`).replace("listen 8080;", `listen 127.0.0.1:${port};`)
    // In production Traefik path-routes /creator on the SAME host to the creator
    // pod (see ingress-admin.yaml); nginx never sees it. The viewer relies on
    // that being one origin -- it posts a view to /creator/api/views/<id> -- so
    // the harness has to reproduce the routing or it is testing a layout that
    // does not exist anywhere. Deliberately anonymous: a visitor is not signed
    // in, and the creator app itself is reached through the auth proxy.
    .replace("location / {", `location /creator/ {\n        proxy_pass http://127.0.0.1:${creator};\n        proxy_set_header Host $http_host;\n        proxy_set_header X-Forwarded-For $remote_addr;\n    }\n\n    location / {`));
  const temp = ["client_body", "proxy", "fastcgi", "uwsgi", "scgi"].map((t) => `${t}_temp_path ${at("tmp")};`).join(" ");
  writeFileSync(at("conf/nginx.conf"), `pid ${at("nginx.pid")};\nerror_log ${at("logs/error.log")};\nevents {}\nhttp {\n  include ${mime};\n  access_log ${at("logs/access.log")};\n  ${temp}\n  include ${at("conf/default.conf")};\n}\n`);
  let running = null;
  const nginx = {
    url, docroot: at("docroot"),
    async start() {
      running = spawn(bin, ["-c", at("conf/nginx.conf"), "-p", dir, "-g", "daemon off;"], { stdio: "ignore" });
      for (let i = 0; i < 300; i++) { try { if ((await fetch(`${url}/healthz`)).ok) return nginx; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 50)); }
      throw new Error(`nginx did not start: ${readFileSync(at("logs/error.log"), "utf8").trim()}`);
    },
    kill() { running?.kill(); running = null; },
  };
  return nginx.start();
}
