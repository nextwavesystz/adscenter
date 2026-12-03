import fs from 'fs';
import path from 'path';
import type { VercelRequest, VercelResponse } from '../_selcom';

export default function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const relayPath = path.resolve(process.cwd(), 'relay', 'selcom-relay.php');
  if (!fs.existsSync(relayPath)) {
    res.status(404).send('Relay file not found.');
    return;
  }

  const content = fs.readFileSync(relayPath);
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', 'attachment; filename="selcom-relay.php"');
  res.status(200).send(content);
}
