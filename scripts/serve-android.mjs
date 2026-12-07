// Comparte únicamente el instalador de sandbox con el celular por la red local.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';

const host = process.argv[2];
const localAddress = Object.values(networkInterfaces()).flat().some((nic) => nic?.family === 'IPv4' && nic.address === host);
if (!localAddress) throw new Error('Indica la dirección IPv4 local del PC como argumento.');
const apk = new URL('../public/descargas/Bolsillo.apk', import.meta.url);
await stat(apk);

createServer(async (req, res) => {
  if (!['GET', 'HEAD'].includes(req.method) || req.url !== '/descargas/Bolsillo.apk') {
    res.writeHead(404).end();
    return;
  }
  try {
    const file = await stat(apk);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': 'attachment; filename="Bolsillo.apk"',
      'Content-Length': file.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    const stream = createReadStream(apk);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } catch {
    res.writeHead(404).end();
  }
}).listen(8785, host, () => console.log(`http://${host}:8785/descargas/Bolsillo.apk`));
