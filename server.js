const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

// Load environment variables
dotenv.config();

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Active configuration state
let config = {
  apiUrl: process.env.PRETIX_API_URL || 'https://pretix.eu',
  apiToken: process.env.PRETIX_API_TOKEN || '',
  organizer: process.env.PRETIX_ORGANIZER || '',
  checkinListId: process.env.PRETIX_CHECKIN_LIST_ID || ''
};

// Scan stats and logs memory cache
const stats = {
  total: 0,
  success: 0,
  failed: 0
};
const scanLogs = [];
const welcomedTeams = new Set();

// Helper to broadcast WS messages
function broadcast(message) {
  const payload = JSON.stringify(message);
  wss.clients.forEach((client) => {
    if (client.readyState === 1) { // OPEN
      client.send(payload);
    }
  });
}

// REST API: Get current status, stats, and logs
app.get('/api/stats', (req, res) => {
  res.json({ stats, config: getMaskedConfig() });
});

app.get('/api/logs', (req, res) => {
  res.json(scanLogs);
});

// REST API: Get configuration (masked for security)
app.get('/api/config', (req, res) => {
  res.json(getMaskedConfig());
});

// REST API: Update configuration dynamically
app.post('/api/config', (req, res) => {
  const { apiUrl, apiToken, organizer, checkinListId } = req.body;

  if (apiUrl) config.apiUrl = apiUrl;
  if (organizer) config.organizer = organizer;
  if (checkinListId) config.checkinListId = checkinListId;
  
  // Only update token if a new one is supplied (and not the masked one)
  if (apiToken && !apiToken.includes('••••')) {
    config.apiToken = apiToken;
  }

  // Persist back to .env file
  try {
    const envContent = `PORT=${process.env.PORT || 3000}
PRETIX_API_URL=${config.apiUrl}
PRETIX_API_TOKEN=${config.apiToken}
PRETIX_ORGANIZER=${config.organizer}
PRETIX_CHECKIN_LIST_ID=${config.checkinListId}
`;
    fs.writeFileSync(path.join(__dirname, '.env'), envContent);
    console.log('[Config] Successfully persisted to .env');
  } catch (err) {
    console.error('[Config] Failed to write .env file:', err);
  }

  broadcast({ type: 'CONFIG_UPDATED', config: getMaskedConfig() });
  res.json({ success: true, config: getMaskedConfig() });
});

// REST API: Perform scan validation against Pretix API
app.post('/api/scan', async (req, res) => {
  const { secret } = req.body;

  if (!secret) {
    return res.status(400).json({ status: 'error', reason: 'empty_secret', explanation: 'No barcode/QR code scanned.' });
  }

  // Validate configuration presence
  if (!config.apiToken || !config.organizer || !config.checkinListId) {
    const errEvent = logFailedScan(secret, 'config_missing', 'Pretix API credentials are not configured on the server.');
    broadcast({ type: 'CHECKIN_FAIL', data: errEvent, stats });
    return res.status(500).json({ status: 'error', reason: 'config_missing', explanation: 'Pretix configuration is missing on server.' });
  }

  try {
    const checkinUrl = `${config.apiUrl.replace(/\/$/, '')}/api/v1/organizers/${config.organizer}/checkinrpc/redeem/?expand=answers.question`;
    console.log(`[Scan] Validating ticket secret against Pretix: ${checkinUrl}`);

    const response = await fetch(checkinUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Token ${config.apiToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        secret: secret,
        lists: [parseInt(config.checkinListId)],
        type: 'entry',
        force: false
      })
    });

    const data = await response.json().catch(() => ({}));

    // If HTTP status is not ok (e.g. 401, 404, 500)
    if (!response.ok) {
      console.error('[Scan] Pretix API HTTP Error:', response.status, data);
      const reason = data.reason || 'http_error';
      const explanation = data.detail || data.reason_explanation || `Pretix API returned status ${response.status}.`;
      const errEvent = logFailedScan(secret, reason, explanation);
      broadcast({ type: 'CHECKIN_FAIL', data: errEvent, stats });
      return res.json({ status: 'error', reason, explanation });
    }

    console.log('[Scan] Pretix API response payload:', data);

    // Standard Pretix checkinrpc/redeem response contains:
    // { "status": "ok" / "error" / "incomplete" / "already_redeemed", ... }
    const statusVal = data.status || 'error';

    if (statusVal === 'ok') {
      const position = data.position || {};
      const attendeeName = position.attendee_name || 'Attendee';
      
      // Extract custom Team Name question value
      let teamNameFound = '';
      if (position.answers && Array.isArray(position.answers)) {
        for (const ans of position.answers) {
          let qTitle = '';
          let qIdentifier = '';
          if (ans.question) {
            if (typeof ans.question === 'object') {
              if (ans.question.question) {
                if (typeof ans.question.question === 'string') {
                  qTitle = ans.question.question;
                } else if (typeof ans.question.question === 'object') {
                  qTitle = ans.question.question.en || Object.values(ans.question.question)[0] || '';
                }
              }
              qIdentifier = ans.question.identifier || '';
            } else {
              qIdentifier = ans.question_identifier || '';
            }
          }

          if (
            (qTitle && qTitle.toLowerCase().trim() === 'team name') ||
            (qIdentifier && qIdentifier.toLowerCase().trim() === 'team_name') ||
            (qIdentifier && qIdentifier.toLowerCase().trim() === 'team-name')
          ) {
            teamNameFound = ans.answer;
            break;
          }
        }
      }

      // Fallback to standard company field if no custom question matches
      if (!teamNameFound) {
        teamNameFound = position.company || '';
      }

      // Main title display: use Team Name, fallback to Attendee Name
      const displayTitle = teamNameFound ? teamNameFound : attendeeName;
      const uniqueKey = displayTitle.toLowerCase().trim();

      // Duplicate prevention for TV display
      let isDuplicate = false;
      if (welcomedTeams.has(uniqueKey)) {
        isDuplicate = true;
      } else {
        welcomedTeams.add(uniqueKey);
      }

      const successEvent = {
        id: Date.now() + Math.random().toString(36).substring(2, 9),
        timestamp: new Date().toISOString(),
        secret: secret,
        status: 'ok',
        name: attendeeName,
        team: teamNameFound || 'Individual',
        displayName: displayTitle,
        isDuplicate: isDuplicate,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };

      scanLogs.unshift(successEvent);
      stats.total++;
      stats.success++;

      console.log(`[Scan] Successful checkin: ${attendeeName} (${teamNameFound || 'Individual'}) | Display: ${displayTitle} | Dup: ${isDuplicate}`);
      broadcast({ type: 'CHECKIN_SUCCESS', data: successEvent, stats });

      return res.json({ status: 'ok', name: attendeeName, team: teamNameFound || 'Individual', displayName: displayTitle, isDuplicate });
    } else {
      // Either "already_redeemed" or "error" with specific reason
      const reason = data.reason || statusVal;
      let explanation = data.reason_explanation || 'Ticket check-in failed.';

      // Determine previous check-in time for "already_redeemed"
      let prevCheckinTime = '';
      if (reason === 'already_redeemed' || statusVal === 'already_redeemed') {
        const position = data.position || {};
        if (position.checkins && Array.isArray(position.checkins) && position.checkins.length > 0) {
          const lastCheckin = position.checkins[position.checkins.length - 1];
          if (lastCheckin.datetime) {
            prevCheckinTime = new Date(lastCheckin.datetime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          }
        }
        if (!prevCheckinTime) {
          prevCheckinTime = 'earlier';
        }
        explanation = `Ticket already checked in. (Last: ${prevCheckinTime})`;
      }

      const errEvent = logFailedScan(secret, reason, explanation);
      broadcast({ type: 'CHECKIN_FAIL', data: errEvent, stats });
      return res.json({ status: 'error', reason, explanation, prevCheckinTime });
    }

  } catch (error) {
    console.error('[Scan] Error reaching Pretix API:', error);
    const errEvent = logFailedScan(secret, 'api_unreachable', 'Failed to connect to the Pretix server. Check network connection.');
    broadcast({ type: 'CHECKIN_FAIL', data: errEvent, stats });
    return res.status(500).json({ status: 'error', reason: 'api_unreachable', explanation: 'Failed to contact Pretix API.' });
  }
});

// REST API: Simulate check-in for testing purposes
app.post('/api/simulate', (req, res) => {
  const { status, name, team, reason } = req.body;

  if (status === 'ok') {
    const displayTitle = team || name || 'Test Team';
    const uniqueKey = displayTitle.toLowerCase().trim();

    let isDuplicate = false;
    if (welcomedTeams.has(uniqueKey)) {
      isDuplicate = true;
    } else {
      welcomedTeams.add(uniqueKey);
    }

    const successEvent = {
      id: 'sim-' + Date.now() + Math.random().toString(36).substring(2, 5),
      timestamp: new Date().toISOString(),
      secret: 'SIMULATED',
      status: 'ok',
      name: name || 'Test User',
      team: team || 'Test Team',
      displayName: displayTitle,
      isDuplicate: isDuplicate,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    scanLogs.unshift(successEvent);
    stats.total++;
    stats.success++;

    broadcast({ type: 'CHECKIN_SUCCESS', data: successEvent, stats });
    res.json({ success: true, data: successEvent });
  } else {
    const errReason = reason || 'invalid';
    let explanation = 'Simulated ticket error.';
    if (errReason === 'already_redeemed') {
      explanation = 'Ticket already checked in. (Last: 09:18 AM)';
    } else if (errReason === 'invalid') {
      explanation = 'Simulated: Invalid ticket code.';
    }

    const errEvent = {
      id: 'sim-' + Date.now() + Math.random().toString(36).substring(2, 5),
      timestamp: new Date().toISOString(),
      secret: 'SIMULATED_ERR',
      status: 'error',
      reason: errReason,
      explanation: explanation,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    scanLogs.unshift(errEvent);
    stats.total++;
    stats.failed++;

    broadcast({ type: 'CHECKIN_FAIL', data: errEvent, stats });
    res.json({ success: true, data: errEvent });
  }
});

// REST API: Retrigger the TV welcome popup for a past checkin
app.post('/api/retrigger', (req, res) => {
  const { id } = req.body;
  const log = scanLogs.find(l => l.id === id);
  if (log && log.status === 'ok') {
    broadcast({ 
      type: 'CHECKIN_SUCCESS', 
      data: log, 
      stats, 
      forceWelcome: true 
    });
    return res.json({ success: true });
  }
  return res.status(404).json({ success: false, error: 'Log entry not found or not successful.' });
});

// REST API: Reset the welcomed teams list
app.post('/api/reset-welcomed', (req, res) => {
  welcomedTeams.clear();
  console.log('[Config] Welcomed teams set cleared.');
  res.json({ success: true });
});

// Helper for error logging
function logFailedScan(secret, reason, explanation) {
  const errEvent = {
    id: Date.now() + Math.random().toString(36).substring(2, 9),
    timestamp: new Date().toISOString(),
    secret: secret,
    status: 'error',
    reason: reason,
    explanation: explanation,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  };
  scanLogs.unshift(errEvent);
  stats.total++;
  stats.failed++;
  return errEvent;
}

// Mask token before sending configuration to UI client
function getMaskedConfig() {
  let maskedToken = '';
  if (config.apiToken) {
    maskedToken = config.apiToken.length > 8 
      ? config.apiToken.substring(0, 4) + '••••' + config.apiToken.substring(config.apiToken.length - 4)
      : '••••••••';
  }
  return {
    apiUrl: config.apiUrl,
    organizer: config.organizer,
    checkinListId: config.checkinListId,
    apiToken: maskedToken
  };
}

// WebSocket Connection Management
wss.on('connection', (ws) => {
  console.log('[WS] Dashboard client connected');
  
  // Send initial data to client
  ws.send(JSON.stringify({
    type: 'INIT',
    stats,
    config: getMaskedConfig(),
    recentLogs: scanLogs.slice(0, 20)
  }));

  ws.on('close', () => {
    console.log('[WS] Dashboard client disconnected');
  });
});

// Start the server
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`================================================`);
  console.log(`Pretix Onboarding Welcome server running on port ${PORT}`);
  console.log(`Open http://localhost:${PORT}/scanner/ to scan codes`);
  console.log(`Open http://localhost:${PORT}/tv/ to show the TV Welcome Screen`);
  console.log(`Open http://localhost:${PORT}/organizer/ to monitor scans`);
  console.log(`================================================`);
});
