/**
 * Find and read the wugweb-voice skill folder (IP6). Server and script use only.
 *
 * Order: the `WUGWEB_VOICE_SKILL_DIR` env var, then a `wugweb_site` checkout found by
 * walking up from the given folder (the site repo sits beside this one). Reads only:
 * nothing here writes to the skill.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { SKILL_FILE_PATHS, type SkillFiles } from './skillSource';

export const VOICE_SKILL_DIR_ENV = 'WUGWEB_VOICE_SKILL_DIR';
const SITE_SKILL_PATH = join('wugweb_site', '.claude', 'skills', 'wugweb-voice');

const isSkillDir = (dir: string) => existsSync(join(dir, 'SKILL.md')) && existsSync(join(dir, 'references', 'words.md'));

export function findVoiceSkillDir(from: string, env: Record<string, string | undefined> = process.env): string | null {
  const fromEnv = env[VOICE_SKILL_DIR_ENV];
  if (fromEnv) return isSkillDir(resolve(fromEnv)) ? resolve(fromEnv) : null;
  let dir = resolve(from);
  for (;;) {
    const candidate = join(dir, SITE_SKILL_PATH);
    if (isSkillDir(candidate)) return candidate;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

export function readSkillFiles(skillDir: string): SkillFiles {
  const read = (p: string) => readFileSync(join(skillDir, p), 'utf8');
  return {
    skillMd: read(SKILL_FILE_PATHS.skillMd),
    voiceMd: read(SKILL_FILE_PATHS.voiceMd),
    wordsMd: read(SKILL_FILE_PATHS.wordsMd),
    corpusMd: read(SKILL_FILE_PATHS.corpusMd),
    metadataJson: read(SKILL_FILE_PATHS.metadataJson),
  };
}
