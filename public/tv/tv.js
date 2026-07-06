// UI Elements
const digitalClock = document.getElementById('digital-clock');
const dateLabel = document.getElementById('date-label');
const statCount = document.getElementById('stat-count');
const recentFeed = document.getElementById('recent-arrivals-feed');
const welcomeModal = document.getElementById('welcome-modal');
const welcomeTeam = document.getElementById('welcome-team');

let ws = null;
let welcomeTimeout = null;

// Clock Widget Updater
function updateClock() {
  const now = new Date();
  
  // Format Time
  let hours = now.getHours();
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12; // the hour '0' should be '12'
  const timeStr = `${String(hours).padStart(2, '0')}:${minutes}:${seconds} ${ampm}`;
  digitalClock.textContent = timeStr;

  // Format Date
  const options = { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' };
  dateLabel.textContent = now.toLocaleDateString('en-US', options);
}

// Double Confetti Explosion
function triggerConfetti() {
  // Left side burst
  confetti({
    particleCount: 80,
    spread: 60,
    origin: { x: 0, y: 0.65 },
    colors: ['#3b82f6', '#06b6d4', '#8b5cf6', '#10b981', '#ffffff']
  });

  // Right side burst
  confetti({
    particleCount: 80,
    spread: 60,
    origin: { x: 1, y: 0.65 },
    colors: ['#3b82f6', '#06b6d4', '#8b5cf6', '#10b981', '#ffffff']
  });
}

// Welcome Overlay Animation Queue
const welcomeQueue = [];
let isProcessingQueue = false;
const HOLD_DURATION = 7000; // 7 seconds display duration per team

function enqueueWelcome(displayName) {
  welcomeQueue.push(displayName);
  if (!isProcessingQueue) {
    processWelcomeQueue();
  }
}

async function processWelcomeQueue() {
  if (welcomeQueue.length === 0) {
    isProcessingQueue = false;
    return;
  }

  isProcessingQueue = true;
  const currentDisplayName = welcomeQueue.shift();

  // Show welcome animation
  await playWelcomeAnimation(currentDisplayName);

  // Short delay between welcomes
  setTimeout(processWelcomeQueue, 600);
}

function playWelcomeAnimation(displayName) {
  return new Promise((resolve) => {
    // Reset overlay view
    welcomeModal.classList.add('hidden');
    
    setTimeout(() => {
      welcomeTeam.textContent = `🎉 Welcome ${displayName}!`;

      welcomeModal.classList.remove('hidden');
      
      // Trigger confetti
      triggerConfetti();

      // Hold view then dismiss and resolve
      setTimeout(() => {
        welcomeModal.classList.add('hidden');
        // Wait for CSS transition (0.5s) to complete
        setTimeout(resolve, 500);
      }, HOLD_DURATION);
    }, 100);
  });
}

// Render a feed entry
function createFeedItem(displayName, time) {
  const item = document.createElement('div');
  item.className = 'feed-item';
  
  item.innerHTML = `
    <div class="feed-attendee">
      <span class="feed-name">${displayName}</span>
      <span class="feed-team">Checked In</span>
    </div>
    <div class="feed-meta">
      <span class="feed-time">${time}</span>
      <span class="feed-status-badge">Entered</span>
    </div>
  `;

  return item;
}

// Setup WebSocket Client
function connectWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}`;
  ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    console.log('[WS Connected] Listening for check-in actions.');
  };

  ws.onmessage = (event) => {
    const payload = JSON.parse(event.data);

    if (payload.type === 'INIT') {
      // Sync statistics
      statCount.textContent = payload.stats.success;

      // Sync recent successful arrivals (filtering out duplicates for unique teams)
      const seenTeams = new Set();
      const successfulLogs = payload.recentLogs.filter(log => {
        if (log.status !== 'ok') return false;
        const key = log.displayName.toLowerCase().trim();
        if (seenTeams.has(key)) return false;
        seenTeams.add(key);
        return true;
      });
      
      if (successfulLogs.length > 0) {
        recentFeed.innerHTML = '';
        successfulLogs.forEach(log => {
          const feedNode = createFeedItem(log.displayName, log.time);
          recentFeed.appendChild(feedNode);
        });
      } else {
        recentFeed.innerHTML = '<div class="feed-empty-state">Waiting for check-ins...</div>';
      }
    }

    if (payload.type === 'CHECKIN_SUCCESS') {
      const data = payload.data;
      
      // Update count
      statCount.textContent = payload.stats.success;

      // Only display on TV dashboard if it's NOT a duplicate (unless forced retrigger)
      const shouldWelcome = !data.isDuplicate || payload.forceWelcome;

      if (shouldWelcome) {
        // Clear empty state if present
        const emptyState = recentFeed.querySelector('.feed-empty-state');
        if (emptyState) {
          recentFeed.innerHTML = '';
        }

        // Add to feed list top
        const feedNode = createFeedItem(data.displayName, data.time);
        recentFeed.insertBefore(feedNode, recentFeed.firstChild);

        // Keep only top 6 feed list entries
        if (recentFeed.children.length > 6) {
          recentFeed.removeChild(recentFeed.lastChild);
        }

        // Queue welcome pop-up card
        enqueueWelcome(data.displayName);
      }
    }
  };

  ws.onclose = () => {
    console.log('[WS Disconnected] Reconnecting in 5 seconds...');
    setTimeout(connectWebSocket, 5000);
  };
}

// Initializations
window.addEventListener('DOMContentLoaded', () => {
  setInterval(updateClock, 1000);
  updateClock();
  connectWebSocket();
});
