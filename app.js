document.addEventListener('DOMContentLoaded', () => {
  const menuItems = document.querySelectorAll('.lefe-item-wrapper');
  menuItems.forEach(item => {
    item.addEventListener('click', () => {
      menuItems.forEach(el => el.classList.remove('active'));
      item.classList.add('active');
      const pageName = item.querySelector('.nameslefeder')?.textContent.trim();
      navigateTo(pageName);
    });
  });

  fetchVictims();
  setInterval(fetchVictims, 3000); // Обновление раз в 3 секунды
});

function navigateTo(pageName) {
  const container = document.getElementById('tableContainer');
  if (pageName === 'User list') {
    fetchVictims();
  } else {
    container.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--placecolor);font-size:24px;">
        Раздел "${pageName}" в разработке...
      </div>
    `;
  }
}

async function fetchVictims() {
  const container = document.getElementById('tableContainer');
  const activeTab = document.querySelector('.lefe-item-wrapper.active .nameslefeder')?.textContent.trim();
  
  // Если открыта не та вкладка, не трогаем контейнер
  if (activeTab && activeTab !== 'User list') return;

  let data = [];
  try {
    const response = await fetch('/api/victims');
    data = await response.json();
  } catch (e) {
    // Если сервер не запущен (например, локальный тест), показываем заглушку
    data = [
      { status: 'online', uid: 'a1b2c3d4', pcName: 'DESKTOP-ABC', ip: '192.168.1.10', os: 'Windows 10' },
      { status: 'offline', uid: 'e5f6g7h8', pcName: 'LAPTOP-XYZ', ip: '10.0.0.5', os: 'Windows 11' }
    ];
  }

  let rowsHTML = '';
  if (data.length === 0) {
      rowsHTML = `<tr><td colspan="7" style="text-align:center; color: var(--placecolor);">Ожидание подключения клиентов...</td></tr>`;
  } else {
      data.forEach((row) => {
        rowsHTML += `
          <tr class="user-row">
            <td><span class="status-dot status-${row.status || 'online'}"></span>${row.status === 'offline' ? 'Offline' : 'Online'}</td>
            <td>${row.uid || 'N/A'}</td>
            <td>${row.pcName || 'Unknown'}</td>
            <td>${row.ip || '0.0.0.0'}</td>
            <td>${row.country || 'N/A'}</td>
            <td>${row.os || 'N/A'}</td>
            <td>Just now</td>
          </tr>
        `;
      });
  }

  container.innerHTML = `
    <table class="user-list-table">
      <thead>
        <tr>
          <th>Status</th>
          <th>UID</th>
          <th>PC Name</th>
          <th>IP Address</th>
          <th>Country</th>
          <th>OS</th>
          <th>Last Online</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHTML}
      </tbody>
    </table>
  `;
}