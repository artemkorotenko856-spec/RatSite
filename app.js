document.addEventListener('DOMContentLoaded', () => {
  const container = document.getElementById('tableContainer');
  const menuMain = document.getElementById('menuMain');
  const menuClient = document.getElementById('menuClient');

  let currentTab = 'webrat';
  let currentClientHwid = null;
  let filter = 'all';
  let pollTimer = null;

  // --- Переключение вкладок ---
  document.querySelectorAll('#menuMain .lefe-item-wrapper, .bottom-account-wrapper').forEach(item => {
    item.addEventListener('click', () => {
      const tab = item.dataset.tab;
      if (!tab) return;
      setActiveMain(item);
      switchTab(tab);
    });
  });

  // --- Клик по действию в меню клиента ---
  menuClient.querySelectorAll('.lefe-item-wrapper').forEach(item => {
    item.addEventListener('click', () => {
      const action = item.dataset.clientAction;
      if (action === 'back') {
        backToMain();
      } else {
        // Пока заглушка для разделов клиента
        renderClientSection(action);
      }
    });
  });

  function setActiveMain(el) {
    document.querySelectorAll('#menuMain .lefe-item-wrapper, .bottom-account-wrapper').forEach(x => x.classList.remove('active'));
    el.classList.add('active');
  }

  function switchTab(tab) {
    currentTab = tab;
    currentClientHwid = null;
    stopPolling();
    if (tab === 'webrat') {
      renderWebRatPage();
    } else if (tab === 'userlist') {
      renderUserList();
      startPolling();
    } else {
      renderPlaceholder(tab);
    }
  }

  function startPolling() {
    stopPolling();
    fetchVictims();
    pollTimer = setInterval(fetchVictims, 3000);
  }
  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

  // --- WebRat страница (о проекте) ---
  function renderWebRatPage() {
    container.innerHTML = `
      <div class="page-placeholder">
        <h1>WebRat</h1>
        <div class="author">Сделал: <b>dodo_paca</b></div>
        <div style="max-width:600px;text-align:center;margin-top:20px;line-height:1.6;color:#bbb;">
          WebRat — это панель управления для удалённого мониторинга и администрирования.
          Выберите раздел «User list» слева, чтобы увидеть подключённых клиентов.
        </div>
      </div>
    `;
  }

  // --- Заглушка ---
  function renderPlaceholder(name) {
    container.innerHTML = `<div class="page-placeholder"><h1>${name}</h1><div>В разработке…</div></div>`;
  }

  // --- User list ---
  function renderUserList() {
    container.innerHTML = `
      <div class="filter-bar" id="filterBar">
        <button class="filter-btn active" data-filter="all">All</button>
        <button class="filter-btn" data-filter="online">Online</button>
        <button class="filter-btn" data-filter="offline">Offline</button>
      </div>
      <div id="tableWrap"></div>
    `;
    document.querySelectorAll('.filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        filter = btn.dataset.filter;
        document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        fetchVictims();
      });
    });
    fetchVictims();
  }

  async function fetchVictims() {
    if (currentTab !== 'userlist') return;
    let data = [];
    try {
      const r = await fetch('/api/victims');
      data = await r.json();
    } catch (e) { console.error('fetch victims error', e); }

    const filtered = data.filter(v => {
      if (filter === 'all') return true;
      return (v.status || 'online') === filter;
    });

    const tableWrap = document.getElementById('tableWrap');
    if (!tableWrap) return;

    const rows = filtered.map(v => {
      const statusClass = (v.status || 'online') === 'online' ? 'online' : 'offline';
      const flag = v.countryCode
        ? `<img class="flag" src="https://flagcdn.com/24x18/${v.countryCode}.png" alt="">`
        : '';
      return `
        <tr class="user-row" data-hwid="${v.hwid}">
          <td><span class="pc-status ${statusClass}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="2" y="3" width="20" height="14" rx="2"/>
              <path d="M8 21h8M12 17v4"/>
            </svg>
          </span></td>
          <td>${v.hwid}</td>
          <td>${v.pcName}</td>
          <td>${v.ip}</td>
          <td>${flag}${v.country}</td>
          <td>${v.os}</td>
          <td>Just now</td>
        </tr>
      `;
    }).join('');

    tableWrap.innerHTML = `
      <table class="user-list-table">
        <thead>
          <tr>
            <th></th><th>HWID</th><th>PC Name</th><th>IP Address</th>
            <th>Country</th><th>OS</th><th>Last Online</th>
          </tr>
        </thead>
        <tbody>
          ${rows || `<tr><td colspan="7" style="text-align:center;color:#888;">Нет клиентов</td></tr>`}
        </tbody>
      </table>
    `;

    // Клик по строке -> переходим в меню клиента
    tableWrap.querySelectorAll('.user-row').forEach(tr => {
      tr.addEventListener('click', () => {
        const hwid = tr.dataset.hwid;
        openClientMenu(hwid);
      });
    });
  }

  // --- Меню клиента ---
  function openClientMenu(hwid) {
    currentClientHwid = hwid;
    menuMain.style.display = 'none';
    menuClient.style.display = 'flex';
    menuClient.style.flexDirection = 'column';
    menuClient.style.gap = '5px';

    // подсветим кнопку Back
    menuClient.querySelectorAll('.lefe-item-wrapper').forEach(x => x.classList.remove('active'));
    menuClient.querySelector('[data-client-action="back"]').classList.add('active');

    container.innerHTML = `<div class="page-placeholder"><h1>${hwid}</h1><div>Выберите действие слева</div></div>`;
  }

  function backToMain() {
    currentClientHwid = null;
    menuClient.style.display = 'none';
    menuMain.style.display = 'flex';
    menuMain.style.flexDirection = 'column';
    menuMain.style.gap = '5px';
    switchTab('userlist');
  }

  function renderClientSection(action) {
    const names = {
      remote: 'Remote desktop',
      processes: 'Processes',
      files: 'File manager',
      webcam: 'Webcam'
    };
    container.innerHTML = `
      <div class="page-placeholder">
        <h1>${names[action] || action}</h1>
        <div>Клиент: ${currentClientHwid}</div>
        <div style="color:#666;margin-top:10px;">В разработке…</div>
      </div>
    `;
  }

  // --- Старт ---
  switchTab('webrat');
});
