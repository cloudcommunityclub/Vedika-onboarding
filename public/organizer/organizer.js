// UI Elements
const statusDot = document.querySelector('.system-status .status-dot');
const statusLabel = document.getElementById('status-label');
const configForm = document.getElementById('config-form');
const configUrl = document.getElementById('config-url');
const configToken = document.getElementById('config-token');
const configOrg = document.getElementById('config-org');
const configList = document.getElementById('config-list');

const simForm = document.getElementById('simulator-form');
const simStatus = document.getElementById('sim-status');
const simNameGroup = document.getElementById('sim-name-group');
const simTeamGroup = document.getElementById('sim-team-group');
const simName = document.getElementById('sim-name');
const simTeam = document.getElementById('sim-team');

const statTotal = document.getElementById('stat-total');
const statSuccess = document.getElementById('stat-success');
const statFailed = document.getElementById('stat-failed');

const logTableBody = document.getElementById('log-table-body');
const toast = document.getElementById('toast');

let ws = null;
let activeConfig = {};

// Handle dynamic visibility of simulator fields
simStatus.addEventListener('change', () => {
  if (simStatus.value === 'ok') {
    simNameGroup.style.display = 'flex';
    simTeamGroup.style.display = 'flex';
  } else {
    simNameGroup.style.display = 'none';
    simTeamGroup.style.display = 'none';
  }
});

// Toast Helper
let toastTimeout = null;
function showToast(message, isError = false) {
  toast.textContent = message;
  toast.className = `toast ${isError ? 'failed' : ''}`;
  if (isError) {
    toast.style.backgroundColor = 'var(--color-error)';
  } else {
    toast.style.backgroundColor = 'var(--color-success)';
  }
  
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toast.classList.add('hidden');
  }, 3000);
}

// Generate Table Row HTML
function createTableRow(log) {
  const row = document.createElement('tr');
  row.id = `log-row-${log.id}`;
  
  const time = new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const badgeClass = log.status === 'ok' ? 'ok' : log.reason;
  let badgeLabel = log.status === 'ok' ? 'Success' : log.reason.replace('_', ' ');
  
  if (log.status === 'ok' && log.isDuplicate) {
    badgeLabel += ' (Dup)';
  }
  
  const nameVal = log.status === 'ok' ? log.name : '-';
  const teamVal = log.status === 'ok' 
    ? `${log.displayName || log.team}${log.isDuplicate ? ' (TV Skipped: Duplicate)' : ''}`
    : log.explanation;

  let actionButton = '';
  if (log.status === 'ok') {
    actionButton = `<button class="btn-retrigger" onclick="retriggerWelcome('${log.id}')">Welcome Again</button>`;
  }

  row.innerHTML = `
    <td style="color: var(--text-gray);">${time}</td>
    <td style="font-family: monospace; font-size: 0.8rem;">${log.secret}</td>
    <td><span class="badge-status ${badgeClass}">${badgeLabel}</span></td>
    <td style="font-weight: 500;">${nameVal}</td>
    <td style="color: ${log.status === 'ok' ? 'var(--color-primary)' : 'var(--text-gray)'};">${teamVal}</td>
    <td>${actionButton}</td>
  `;
  
  return row;
}

// Call Retrigger Endpoint
async function retriggerWelcome(logId) {
  try {
    const res = await fetch('/api/retrigger', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: logId })
    });
    
    if (res.ok) {
      showToast('Retriggered welcome alert on TV!');
    } else {
      showToast('Failed to retrigger event.', true);
    }
  } catch (err) {
    console.error(err);
    showToast('Network error retriggering event.', true);
  }
}

// WebSocket setup
function connectWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}`;
  ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    statusDot.className = 'dot connected';
    statusLabel.textContent = 'Portal Connected';
  };

  ws.onmessage = (event) => {
    const payload = JSON.parse(event.data);

    if (payload.type === 'INIT') {
      // Sync Stats
      updateStats(payload.stats);
      
      // Load Configuration
      activeConfig = payload.config;
      configUrl.value = activeConfig.apiUrl;
      configOrg.value = activeConfig.organizer;
      configList.value = activeConfig.checkinListId;
      configToken.placeholder = activeConfig.apiToken ? '•••••••• (Configured)' : 'No Token Set';

      // Load Recent Logs
      if (payload.recentLogs && payload.recentLogs.length > 0) {
        logTableBody.innerHTML = '';
        payload.recentLogs.forEach(log => {
          logTableBody.appendChild(createTableRow(log));
        });
      }
    }

    if (payload.type === 'CONFIG_UPDATED') {
      activeConfig = payload.config;
      configUrl.value = activeConfig.apiUrl;
      configOrg.value = activeConfig.organizer;
      configList.value = activeConfig.checkinListId;
      configToken.placeholder = '•••••••• (Configured)';
      configToken.value = ''; // clear edited password value
      showToast('Configuration updated by server.');
    }

    if (payload.type === 'CHECKIN_SUCCESS' || payload.type === 'CHECKIN_FAIL') {
      // Update counters
      updateStats(payload.stats);

      // Remove empty state message if present
      const emptyRow = logTableBody.querySelector('.table-empty');
      if (emptyRow) {
        logTableBody.innerHTML = '';
      }

      // Prepend scanned row
      const newRow = createTableRow(payload.data);
      logTableBody.insertBefore(newRow, logTableBody.firstChild);
    }
  };

  ws.onclose = () => {
    statusDot.className = 'dot disconnected';
    statusLabel.textContent = 'Offline. Retrying...';
    setTimeout(connectWebSocket, 5000);
  };
}

function updateStats(stats) {
  statTotal.textContent = stats.total;
  statSuccess.textContent = stats.success;
  statFailed.textContent = stats.failed;
}

// Config Form Submit handler
configForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  
  const payload = {
    apiUrl: configUrl.value.trim(),
    organizer: configOrg.value.trim(),
    checkinListId: parseInt(configList.value)
  };
  
  // Only send token if user typed a new one
  if (configToken.value) {
    payload.apiToken = configToken.value.trim();
  }

  try {
    const res = await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (res.ok) {
      showToast('Settings saved & persisted!');
    } else {
      showToast('Failed to save settings.', true);
    }
  } catch (err) {
    console.error(err);
    showToast('Network error while saving.', true);
  }
});

// Simulator Form Submit handler
simForm.addEventListener('submit', async (e) => {
  e.preventDefault();

  const payload = {
    status: simStatus.value
  };

  if (payload.status === 'ok') {
    payload.name = simName.value.trim();
    payload.team = simTeam.value.trim();
  } else {
    payload.reason = simStatus.value;
  }

  try {
    const res = await fetch('/api/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (res.ok) {
      showToast('Injected simulated scan!');
    } else {
      showToast('Failed to inject simulation.', true);
    }
  } catch (err) {
    console.error(err);
    showToast('Network error sending simulation.', true);
  }
});

// Init on load
window.addEventListener('DOMContentLoaded', () => {
  connectWebSocket();
  
  const resetCacheBtn = document.getElementById('reset-cache-btn');
  if (resetCacheBtn) {
    resetCacheBtn.addEventListener('click', async () => {
      try {
        const res = await fetch('/api/reset-welcomed', { method: 'POST' });
        if (res.ok) {
          showToast('Welcomed unique team list reset!');
        } else {
          showToast('Failed to reset unique team list.', true);
        }
      } catch (err) {
        console.error(err);
        showToast('Network error resetting list.', true);
      }
    });
  }
});
