import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const SKILLS_DIR = join(ROOT, 'Skills'); 

function frontmatter(md) {
  const m = md.match(/^---\s*([\s\S]*?)\s*---/);
  const o = {};
  if (m) for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) o[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return o;
}

const groups = [];
for (const g of readdirSync(SKILLS_DIR).sort()) {
  const groupPath = join(SKILLS_DIR, g);
  
  if (!statSync(groupPath).isDirectory()) continue;

  const skills = [];
  for (const s of readdirSync(groupPath)) {
    let md; 
    try { 
      md = readFileSync(join(groupPath, s, 'SKILL.md'), 'utf8'); 
    } catch { 
      continue; 
    }
    
    const fm = frontmatter(md);
    skills.push({ slug: s, name: fm.name || s, description: fm.description || '' });
  }
  
  if (skills.length) groups.push({ group: g, skills });
}

const total = groups.reduce((n, x) => n + x.skills.length, 0);
const out = join(ROOT, 'skills.json');

// Only rewrite when the catalogue itself changed. Stamping a fresh generatedAt on
// every run would make the pre-commit hook dirty skills.json on every commit.
let prev = null;
try { prev = JSON.parse(readFileSync(out, 'utf8')); } catch { /* no manifest yet */ }
const unchanged = prev
  && JSON.stringify([prev.total, prev.groups]) === JSON.stringify([total, groups]);

if (unchanged) {
  console.log('skills.json already up to date:', total, 'skills');
} else {
  writeFileSync(out, JSON.stringify({ generatedAt: new Date().toISOString(), total, groups }, null, 2));
  console.log('skills.json written:', total, 'skills from the Skills directory');
}