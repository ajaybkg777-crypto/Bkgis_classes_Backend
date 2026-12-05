import { readConfig } from '../config/env.js';
import sharp from 'sharp';
import { saveTalentFiles, readTalentFile, removeTalentFiles } from '../services/talentFiles.js';

const config = readConfig().talent;
let documents = [];
try {
  const buffer = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#ffffff' } }).png().toBuffer();
  documents = await saveTalentFiles({ photograph: [{ buffer }] }, config, false);
  const stored = await readTalentFile(documents[0], config);
  const metadata = await sharp(stored).metadata();
  if (metadata.format !== 'webp' || metadata.width !== 8 || metadata.height !== 8) throw new Error('Storage round trip failed');
  console.log('PASS private encrypted storage: write, decrypt and image validation');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await removeTalentFiles(documents);
}
