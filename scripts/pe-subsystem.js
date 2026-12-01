// Переключает PE Subsystem с CONSOLE(3) на GUI(2): у EXE не будет чёрного окна.
// Использование: node scripts/pe-subsystem.js <file.exe>
import fs from 'node:fs';

const file = process.argv[2];
if (!file) { console.error('нет файла'); process.exit(1); }
const buf = fs.readFileSync(file);

if (buf.readUInt16LE(0) !== 0x5a4d) { console.error('не MZ'); process.exit(1); }
const pe = buf.readUInt32LE(0x3c);
if (buf.toString('ascii', pe, pe + 4) !== 'PE\0\0') { console.error('не PE'); process.exit(1); }
const magic = buf.readUInt16LE(pe + 24); // OptionalHeader.Magic (PE32+ = 0x20b)
if (magic !== 0x20b) { console.error('не PE32+ (magic=0x' + magic.toString(16) + ')'); process.exit(1); }
const subOff = pe + 24 + 0x44; // OptionalHeader.Subsystem для PE32+ (после CheckSum)
const cur = buf.readUInt16LE(subOff);
if (cur === 2) { console.log('subsystem: уже GUI(2)'); process.exit(0); }
if (cur !== 3) { console.error('неожидаемый subsystem=' + cur); process.exit(1); }
buf.writeUInt16LE(2, subOff);
fs.writeFileSync(file, buf);
console.log('subsystem: CONSOLE(3) → GUI(2)');
