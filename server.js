
const express = require('express');
const cors = require('cors');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const app = express();
const PORT = process.env.PORT || 3000;

// ========== CORS Configuration ==========
// Allow all origins with full headers — needed for fetch() from browser
const corsOptions = {
  origin: '*',
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Range'],
  exposedHeaders: ['Content-Length', 'Content-Disposition', 'Content-Type'],
  optionsSuccessStatus: 200
};

app.use(cors(corsOptions));

// Handle preflight OPTIONS for all routes explicitly
app.options('*', cors(corsOptions));

app.use(express.json());

// ========== Helpers ==========
function valid(url) {
  return /youtube\.com|youtu\.be/.test(url || '');
}

function clean(name) {
  return (name || 'audio')
    .replace(/[^a-zA-Z0-9_\-. ]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 80);
}

// ========== Health Check ==========
app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

// ========== Video Info Endpoint ==========
// Frontend calls this first to get title, duration, thumbnail
app.post('/api/video-info', (req, res) => {
  try {
    const url = req.body.url;

    if (!valid(url)) {
      return res.status(400).json({ error: 'Invalid URL' });
    }

    const args = [
      '--cookies', 'cookies.txt',
      '--no-playlist',
      '--no-warnings',
      '--print', '%(title)s|||%(duration)s|||%(thumbnail)s|||%(id)s',
      url
    ];

    const ytdlp = spawn('yt-dlp', args);
    let output = '';
    let errOutput = '';

    ytdlp.stdout.on('data', d => { output += d.toString(); });
    ytdlp.stderr.on('data', d => { errOutput += d.toString(); });

    ytdlp.on('close', code => {
      if (code !== 0 || !output.trim()) {
        return res.status(500).json({
          error: 'Failed to fetch video info',
          details: errOutput
        });
      }

      const parts = output.trim().split('|||');
      const title = parts[0] || 'YouTube Audio';
      const duration = parseInt(parts[1]) || 0;
      const thumbnail = parts[2] || '';
      const videoId = parts[3] || '';

      res.json({
        success: true,
        title,
        duration,
        thumbnail,
        videoId
      });
    });

  } catch (e) {
    res.status(500).json({ error: 'Server error', details: e.message });
  }
});

// ========== Stream / Convert Endpoint ==========
app.get('/api/stream', (req, res) => {
  try {
    const url = req.query.url;
    const title = clean(req.query.title);

    if (!valid(url)) {
      return res.status(400).json({ error: 'Invalid URL' });
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytmp3-'));
    const outputTemplate = path.join(tmpDir, '%(title)s.%(ext)s');

    const args = [
      '--cookies', 'cookies.txt',
      '-f', 'ba/bestaudio/best',
      '-x',
      '--audio-format', 'mp3',
      '--audio-quality', '0',
      '--no-playlist',
      '--no-warnings',
      '-o', outputTemplate,
      url
    ];

    const ytdlp = spawn('yt-dlp', args);
    let err = '';

    ytdlp.stderr.on('data', d => {
      err += d.toString();
      console.log(d.toString());
    });

    ytdlp.on('close', code => {
      const files = fs.readdirSync(tmpDir).filter(f => f.endsWith('.mp3'));

      if (code !== 0 || files.length === 0) {
        // CORS headers must be set even on error responses
        res.setHeader('Access-Control-Allow-Origin', '*');
        return res.status(500).json({
          error: 'Audio conversion failed',
          details: err
        });
      }

      const mp3 = path.join(tmpDir, files[0]);
      const stat = fs.statSync(mp3);

      // Set CORS + file headers — explicitly include CORS so fetch() can read them
      res.writeHead(200, {
        'Content-Type': 'audio/mpeg',
        'Content-Length': stat.size,
        'Content-Disposition': `attachment; filename="${title}.mp3"`,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'Content-Length, Content-Disposition'
      });

      const stream = fs.createReadStream(mp3);
      stream.pipe(res);

      stream.on('close', () => {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch(e) {}
      });
    });

  } catch (e) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.status(500).json({ error: 'Server error', details: e.message });
  }
});

app.listen(PORT, () => {
  console.log('Server running on', PORT);
});
