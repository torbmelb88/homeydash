// Bygg og deploy dashbordet til webserveren.
//
//   npm run deploy                      bygg + last opp
//   npm run deploy -- --dry-run         bare kontrollene, ingenting bygges eller lastes opp
//
// Kontroller før noe lastes opp (hver kan overstyres med et flagg når du vet hva du gjør):
//   1. Ingen ucommittede endringer i sporede filer          --allow-dirty
//   2. HEAD er pushet til origin                            --allow-unpushed
//   3. Det som kjører på serveren er en forgjenger av HEAD  --allow-rollback
//      (ellers ruller deployen tilbake noe en annen sjekkout har lagt ut)
//
// Bygget får en version.json (commit, tidspunkt) som også ligger på serveren:
//   <DEPLOY_URL>/version.json
// Deploy-målet står i .env (DEPLOY_SSH, DEPLOY_PATH, DEPLOY_KEY, DEPLOY_URL) – ikke i repoet.
import fs from 'fs';
import path from 'path';
import { spawn, spawnSync } from 'child_process';
import { ROOT, loadEnv, requireEnv } from './lib.mjs';

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const env = loadEnv();
requireEnv(env, ['DEPLOY_SSH', 'DEPLOY_PATH']);

const run = (cmd, argv, opts = {}) => spawnSync(cmd, argv, { cwd: ROOT, encoding: 'utf8', ...opts });
const git = (...argv) => { const r = run('git', argv); return r.status === 0 ? r.stdout.trim() : null; };
const sshArgs = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=no', '-o', 'ConnectTimeout=10',
    ...(env.DEPLOY_KEY ? ['-i', env.DEPLOY_KEY] : []), env.DEPLOY_SSH];
const ssh = (command) => run('ssh', [...sshArgs, command]);
// Stien brukes i et shell på serveren: tillat bare ufarlige tegn
if (!/^[A-Za-z0-9_./~-]+$/.test(env.DEPLOY_PATH)) { console.error('DEPLOY_PATH inneholder ugyldige tegn'); process.exit(2); }
const remote = env.DEPLOY_PATH;

const problems = [];
const block = (flag, msg) => { if (args.has(flag)) console.log(`  (overstyrt med ${flag}) ${msg}`); else problems.push(`${msg}\n     Overstyr med ${flag}`); };

// ── Kontroller ───────────────────────────────────────────────────────────────
const head = git('rev-parse', 'HEAD');
if (!head) { console.error('Ikke et git-repo'); process.exit(2); }
const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
const dirtyFiles = (run('git', ['status', '--porcelain', '--untracked-files=no']).stdout || '')
    .split('\n').map(l => l.slice(3).trim()).filter(Boolean);
console.log(`Repo: ${branch} @ ${head.slice(0, 7)} – ${git('log', '-1', '--format=%s')}`);

if (dirtyFiles.length) block('--allow-dirty', `Ucommittede endringer følger med i bygget:\n${dirtyFiles.map(f => '       ' + f).join('\n')}`);

run('git', ['fetch', '--quiet', 'origin']);
const pushed = (git('branch', '-r', '--contains', head) || '').trim().length > 0;
if (!pushed) block('--allow-unpushed', 'HEAD er ikke pushet til origin. En annen sjekkout kan ikke se denne koden.');

const remoteVersionRaw = ssh(`cat ${remote}/version.json 2>/dev/null`);
if (remoteVersionRaw.status !== 0 && remoteVersionRaw.stderr.trim()) { console.error(`Fikk ikke kontakt med serveren: ${remoteVersionRaw.stderr.trim()}`); process.exit(2); }
let remoteVersion = null;
try { remoteVersion = JSON.parse(remoteVersionRaw.stdout); } catch { /* ingen version.json på serveren */ }
if (!remoteVersion) {
    console.log('Serveren: ingen version.json (bygget der er eldre enn deploy-skriptet)');
} else {
    const known = run('git', ['cat-file', '-e', `${remoteVersion.commit}^{commit}`]).status === 0;
    const ancestor = known && run('git', ['merge-base', '--is-ancestor', remoteVersion.commit, head]).status === 0;
    console.log(`Serveren: ${remoteVersion.commit?.slice(0, 7)}${remoteVersion.dirty ? ' + ucommittede endringer' : ''}, bygget ${new Date(remoteVersion.builtAt).toLocaleString('nb-NO')}`);
    if (!known) block('--allow-rollback', `Serveren kjører ${remoteVersion.commit?.slice(0, 7)}, som ikke finnes i dette repoet. Noen har deployet fra en annen sjekkout – hent endringene før du deployer.`);
    else if (!ancestor) block('--allow-rollback', `Serveren kjører ${remoteVersion.commit.slice(0, 7)}, som ikke er en forgjenger av HEAD. Deploy herfra ruller den tilbake.`);
    else if (remoteVersion.dirty && remoteVersion.commit === head && !dirtyFiles.length) console.log('  NB: serverens bygg hadde ucommittede endringer som ikke er med nå.');
}

if (problems.length) {
    console.error(`\nDeploy stoppet:\n${problems.map(p => '  ✗ ' + p).join('\n')}`);
    process.exit(1);
}
if (dryRun) { console.log('\nKontrollene er OK (--dry-run: ingenting bygget eller lastet opp).'); process.exit(0); }

// ── Bygg ─────────────────────────────────────────────────────────────────────
console.log('\nBygger …');
const build = run(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'build'], { stdio: 'inherit', shell: process.platform === 'win32' });
if (build.status !== 0) { console.error('Bygget feilet'); process.exit(1); }
const dist = path.join(ROOT, 'dist');
const version = { commit: head, branch, dirty: dirtyFiles.length > 0, dirtyFiles, builtAt: new Date().toISOString() };
fs.writeFileSync(path.join(dist, 'version.json'), JSON.stringify(version, null, 2));
const assets = fs.readdirSync(path.join(dist, 'assets'));
if (!assets.every(f => /^[A-Za-z0-9_.-]+$/.test(f))) { console.error('Uventede filnavn i dist/assets'); process.exit(1); }

// ── Last opp ─────────────────────────────────────────────────────────────────
console.log(`Laster opp til ${env.DEPLOY_SSH}:${remote} …`);
await new Promise((resolve, reject) => {
    const tar = spawn('tar', ['czf', '-', '-C', dist, '.'], { cwd: ROOT });
    const up = spawn('ssh', [...sshArgs, `tar xzf - -C ${remote}`], { stdio: ['pipe', 'inherit', 'inherit'] });
    tar.stdout.pipe(up.stdin);
    tar.on('error', reject); up.on('error', reject);
    tar.on('close', code => { if (code !== 0) reject(new Error(`tar avsluttet med ${code}`)); });
    up.on('close', code => code === 0 ? resolve() : reject(new Error(`opplasting avsluttet med ${code}`)));
});

// Fjern gamle assets. Lista over filer som skal beholdes sendes som en shell-variabel –
// ikke via stdin, som tømmes i første iterasjon (da ble alt slettet, 1/11-2026).
const cleanup = ssh(`cd ${remote}/assets && KEEP=" ${assets.join(' ')} " && for f in *; do case "$KEEP" in *" $f "*) ;; *) echo "  fjernet $f"; rm -f -- "$f";; esac; done`);
if (cleanup.stdout.trim()) console.log(cleanup.stdout.trimEnd());

// ── Verifiser ────────────────────────────────────────────────────────────────
const check = ssh(`cat ${remote}/version.json && cd ${remote}/assets && ls`);
const onServer = check.stdout;
const okVersion = onServer.includes(head);
const missing = assets.filter(f => !onServer.includes(f));
if (!okVersion || missing.length) {
    console.error(`Verifisering feilet: ${!okVersion ? 'version.json stemmer ikke. ' : ''}${missing.length ? 'Mangler på serveren: ' + missing.join(', ') : ''}`);
    process.exit(1);
}
if (env.DEPLOY_URL) {
    // Selvsignert sertifikat på hjemmeserveren: curl -k
    const js = assets.find(f => f.endsWith('.js'));
    const http = run('curl', ['-sk', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null', '-w', '%{http_code}', `${env.DEPLOY_URL}/assets/${js}`]);
    if (http.stdout.trim() !== '200') { console.error(`Verifisering feilet: ${env.DEPLOY_URL}/assets/${js} svarte ${http.stdout.trim() || 'ikke'}`); process.exit(1); }
    console.log(`Webserveren svarer 200 på ${js}`);
}
console.log(`\nDeployet ${head.slice(0, 7)}${version.dirty ? ' (med ucommittede endringer)' : ''}.`);
