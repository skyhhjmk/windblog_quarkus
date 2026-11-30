import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const projectRoot = process.cwd();
const targetClassesDir = path.join(projectRoot, 'target', 'classes');
const resourcesDir = path.join(targetClassesDir, 'META-INF', 'resources');
const bundlePath = path.join(targetClassesDir, 'windblog-resources.zip');
const manifestPath = path.join(targetClassesDir, 'windblog-assets.properties');

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[i] = c >>> 0;
    }
    return table;
})();

function crc32(buffer) {
    let crc = 0xffffffff;
    for (let i = 0; i < buffer.length; i++) {
        crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function collectFiles(rootDir, currentDir = rootDir) {
    if (!fs.existsSync(currentDir)) {
        return [];
    }
    const entries = fs.readdirSync(currentDir, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name));
    const files = [];
    for (const entry of entries) {
        const fullPath = path.join(currentDir, entry.name);
        if (entry.isDirectory()) {
            files.push(...collectFiles(rootDir, fullPath));
        } else if (entry.isFile()) {
            const relPath = path.relative(rootDir, fullPath).split(path.sep).join('/');
            files.push({ fullPath, relPath });
        }
    }
    return files;
}

function buildZip(files) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const { fullPath, relPath } of files) {
        const raw = fs.readFileSync(fullPath);
        const compressed = zlib.deflateRawSync(raw, { level: 9 });
        const useDeflate = compressed.length < raw.length;
        const payload = useDeflate ? compressed : raw;
        const method = useDeflate ? 8 : 0;
        const nameBuf = Buffer.from(relPath, 'utf8');
        const crc = crc32(raw);

        const localHeader = Buffer.alloc(30);
        localHeader.writeUInt32LE(0x04034b50, 0);
        localHeader.writeUInt16LE(20, 4);
        localHeader.writeUInt16LE(0x0800, 6);
        localHeader.writeUInt16LE(method, 8);
        localHeader.writeUInt16LE(0, 10);
        localHeader.writeUInt16LE(0, 12);
        localHeader.writeUInt32LE(crc, 14);
        localHeader.writeUInt32LE(payload.length, 18);
        localHeader.writeUInt32LE(raw.length, 22);
        localHeader.writeUInt16LE(nameBuf.length, 26);
        localHeader.writeUInt16LE(0, 28);

        localParts.push(localHeader, nameBuf, payload);

        const centralHeader = Buffer.alloc(46);
        centralHeader.writeUInt32LE(0x02014b50, 0);
        centralHeader.writeUInt16LE(20, 4);
        centralHeader.writeUInt16LE(20, 6);
        centralHeader.writeUInt16LE(0x0800, 8);
        centralHeader.writeUInt16LE(method, 10);
        centralHeader.writeUInt16LE(0, 12);
        centralHeader.writeUInt16LE(0, 14);
        centralHeader.writeUInt32LE(crc, 16);
        centralHeader.writeUInt32LE(payload.length, 20);
        centralHeader.writeUInt32LE(raw.length, 24);
        centralHeader.writeUInt16LE(nameBuf.length, 28);
        centralHeader.writeUInt16LE(0, 30);
        centralHeader.writeUInt16LE(0, 32);
        centralHeader.writeUInt16LE(0, 34);
        centralHeader.writeUInt16LE(0, 36);
        centralHeader.writeUInt32LE(0, 38);
        centralHeader.writeUInt32LE(offset, 42);

        centralParts.push(centralHeader, nameBuf);
        offset += localHeader.length + nameBuf.length + payload.length;
    }

    const centralDir = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(centralDir.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, centralDir, eocd]);
}

function updateManifest(bundleHash) {
    let lines = [];
    if (fs.existsSync(manifestPath)) {
        lines = fs.readFileSync(manifestPath, 'utf8')
            .split(/\r?\n/)
            .filter((line) => line.trim() !== '' && !line.startsWith('resourcesBundleHash='));
    }
    lines.push(`resourcesBundleHash=${bundleHash}`);
    fs.mkdirSync(targetClassesDir, { recursive: true });
    fs.writeFileSync(manifestPath, `${lines.join('\n')}\n`, 'utf8');
}

function main() {
    if (!fs.existsSync(resourcesDir)) {
        console.log('[pack-resources] target/classes/META-INF/resources not found, skipping.');
        return;
    }

    const files = collectFiles(resourcesDir);
    if (files.length === 0) {
        console.log('[pack-resources] No static resources to pack, skipping.');
        return;
    }

    const start = Date.now();
    let rawBytes = 0;
    for (const file of files) {
        rawBytes += fs.statSync(file.fullPath).size;
    }

    const zipBuffer = buildZip(files);
    fs.writeFileSync(bundlePath, zipBuffer);
    const bundleHash = crypto.createHash('sha256').update(zipBuffer).digest('hex');
    updateManifest(bundleHash);

    fs.rmSync(resourcesDir, { recursive: true, force: true });

    const elapsed = Date.now() - start;
    const rawMb = (rawBytes / (1024 * 1024)).toFixed(2);
    const zipMb = (zipBuffer.length / (1024 * 1024)).toFixed(2);
    console.log(`[pack-resources] Packed ${files.length} files (${rawMb} MB -> ${zipMb} MB) into windblog-resources.zip in ${elapsed}ms.`);
}

main();
