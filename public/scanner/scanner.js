// Web Audio API context for sound effects
let audioCtx = null;

function initAudio() {
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  } catch (e) {
    console.error('Web Audio API not supported', e);
  }
}

// Sound Synthesis: Pleasant Success Chime (C major arpeggio)
function playSuccessSound() {
  if (!audioCtx) initAudio();
  if (!audioCtx) return;
  
  // Resume context if suspended (browser security)
  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }

  const now = audioCtx.currentTime;
  const playTone = (freq, start, duration) => {
    const osc = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, start);
    
    gainNode.gain.setValueAtTime(0.12, start);
    gainNode.gain.exponentialRampToValueAtTime(0.001, start + duration - 0.02);
    
    osc.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    
    osc.start(start);
    osc.stop(start + duration);
  };

  playTone(523.25, now, 0.15);       // C5
  playTone(659.25, now + 0.07, 0.15);  // E5
  playTone(783.99, now + 0.14, 0.25);  // G5
}

// Sound Synthesis: Low Buzz for Error/Warning
function playErrorSound() {
  if (!audioCtx) initAudio();
  if (!audioCtx) return;

  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }

  const now = audioCtx.currentTime;
  const playBuzz = (start, duration) => {
    const osc = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, start);
    osc.frequency.linearRampToValueAtTime(95, start + duration);
    
    gainNode.gain.setValueAtTime(0.12, start);
    gainNode.gain.exponentialRampToValueAtTime(0.001, start + duration - 0.02);
    
    osc.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    
    osc.start(start);
    osc.stop(start + duration);
  };

  playBuzz(now, 0.15);
  playBuzz(now + 0.18, 0.22);
}

// Icons SVGs
const icons = {
  success: `<svg viewBox="0 0 24 24"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>`,
  warning: `<svg viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>`,
  error: `<svg viewBox="0 0 24 24"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>`
};

// UI Elements
const alertOverlay = document.getElementById('alert-overlay');
const alertIcon = document.getElementById('alert-icon');
const alertTitle = document.getElementById('alert-title');
const alertSubtitle = document.getElementById('alert-subtitle');
const alertExtra = document.getElementById('alert-extra');
const alertDismiss = document.getElementById('alert-dismiss');
const manualForm = document.getElementById('manual-form');
const ticketSecretInput = document.getElementById('ticket-secret');
const statusDot = document.querySelector('.status-indicator .dot');
const statusText = document.querySelector('.status-text');

let html5QrcodeScanner = null;
let isAlertActive = false;
let autoDismissTimeout = null;

// Initialize WebSocket for Server Status Connection
function setupWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}`;
  const ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    statusDot.className = 'dot connected';
    statusText.innerText = 'Connected';
  };

  ws.onclose = () => {
    statusDot.className = 'dot disconnected';
    statusText.innerText = 'Offline';
    // Reconnect in 5s
    setTimeout(setupWebSocket, 5000);
  };
}

// Dismiss active alert
function dismissAlert() {
  if (!isAlertActive) return;
  
  clearTimeout(autoDismissTimeout);
  alertOverlay.className = 'alert-overlay hidden';
  isAlertActive = false;

  // Clear manual inputs
  ticketSecretInput.value = '';

  // Resume camera scanning if active
  if (html5QrcodeScanner) {
    // html5-qrcode does not have a direct pause() but we can check if it is scanning
  }
}

alertDismiss.addEventListener('click', dismissAlert);
alertOverlay.addEventListener('click', (e) => {
  if (e.target === alertOverlay || e.target.closest('.alert-content')) {
    dismissAlert();
  }
});

// Show scan result popup
function showAlert(type, title, subtitle, extra) {
  isAlertActive = true;
  
  // Set alert theme color
  alertOverlay.className = `alert-overlay ${type}`;
  alertIcon.innerHTML = icons[type];
  alertTitle.innerText = title;
  alertSubtitle.innerText = subtitle;
  alertExtra.innerText = extra;

  // Sound feedback
  if (type === 'success') {
    playSuccessSound();
  } else {
    playErrorSound();
  }

  // Auto dismiss after 5 seconds
  clearTimeout(autoDismissTimeout);
  autoDismissTimeout = setTimeout(dismissAlert, 5000);
}

// Call API to validate ticket
async function submitScan(secret) {
  if (isAlertActive) return; // Prevent double trigger

  // Try initializing audio context on action
  if (!audioCtx) initAudio();

  try {
    const response = await fetch('/api/scan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ secret })
    });

    const result = await response.json();

    if (result.status === 'ok') {
      showAlert('success', 'Check-in Successful', result.name, result.team);
    } else {
      if (result.reason === 'already_redeemed') {
        const timeText = result.prevCheckinTime ? `Checked in at ${result.prevCheckinTime}` : 'Ticket already used';
        showAlert('warning', 'Already Checked In', 'Redeemed', timeText);
      } else {
        // invalid, unpaid, canceled, etc.
        const headerTitle = result.reason === 'invalid' ? 'Invalid QR Code' : 'Scan Rejected';
        showAlert('error', headerTitle, result.reason.toUpperCase(), result.explanation);
      }
    }
  } catch (err) {
    console.error('Scan submission error:', err);
    showAlert('error', 'Network Error', 'CONNECTION FAILED', 'Unable to reach backend server.');
  }
}

// Manual Form Submit Handler
manualForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const secret = ticketSecretInput.value.trim();
  if (secret) {
    submitScan(secret);
  }
});

// Camera Scanner Setup
function onScanSuccess(decodedText, decodedResult) {
  // If alert is already active, ignore
  if (isAlertActive) return;
  
  // Submit code to backend
  submitScan(decodedText);
}

function onScanFailure(error) {
  // Silent fail - standard QR scanning attempts
}

function startScanner() {
  html5QrcodeScanner = new Html5QrcodeScanner(
    "reader", 
    { 
      fps: 10, 
      qrbox: { width: 250, height: 250 },
      rememberLastUsedCamera: true,
      supportedScanTypes: [Html5QrcodeScanType.SCAN_TYPE_CAMERA]
    },
    /* verbose= */ false
  );
  html5QrcodeScanner.render(onScanSuccess, onScanFailure);
}

// Init scanner and sockets on page load
window.addEventListener('DOMContentLoaded', () => {
  startScanner();
  setupWebSocket();
});
