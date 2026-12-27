* { box-sizing: border-box; }
body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
.hidden { display: none !important; }

.screen { position: fixed; inset: 0; }

/* Экран входа */
#login-screen {
  display: flex; align-items: center; justify-content: center;
  background: linear-gradient(135deg, #1f2937, #111827);
  z-index: 10;
}
.login-box {
  background: white; padding: 32px; border-radius: 12px;
  width: 90%; max-width: 380px; box-shadow: 0 20px 60px rgba(0,0,0,0.4);
}
.login-box h1 { margin: 0 0 4px; font-size: 24px; text-align: center; }
.login-box p { margin: 0 0 24px; color: #6b7280; text-align: center; font-size: 14px; }
.login-box label { display: block; margin-bottom: 12px; font-size: 14px; color: #374151; }
.login-box input {
  width: 100%; padding: 10px; border: 1px solid #d1d5db;
  border-radius: 6px; margin-top: 4px; font-size: 15px; font-family: inherit;
}
.login-box button {
  width: 100%; padding: 12px; background: #2563eb; color: white;
  border: none; border-radius: 6px; font-size: 15px; font-weight: 500;
  cursor: pointer; margin-top: 8px;
}
.login-box button:hover { background: #1d4ed8; }
.error { color: #dc2626; font-size: 13px; margin-top: 12px; text-align: center; min-height: 18px; }

/* Основное приложение */
#app-screen {
  display: flex;
  height: 100vh;
  height: 100dvh;
}
#sidebar {
  width: 340px;
  background: #1f2937;
  color: white;
  overflow-y: auto;
  padding: 16px;
  flex-shrink: 0;
}
.sidebar-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
#sidebar h1 { font-size: 18px; margin: 0; }
.header-actions { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
#logout-btn {
  background: transparent; border: none; font-size: 20px; cursor: pointer;
  color: #9ca3af; padding: 4px;
}
#logout-btn:hover { color: white; }
#import-btn {
  background: #6b7280; color: #fff; border: none; border-radius: 6px;
  padding: 6px 8px; font-size: 14px; cursor: pointer;
}
#bulk-delete-photos-btn {
  background: #b91c1c; color: #fff; border: none; border-radius: 6px;
  padding: 6px 8px; font-size: 12px; cursor: pointer; font-weight: 600;
  white-space: nowrap;
}
#snow-reset-btn {
  background: #0ea5e9; color: white; border: none; border-radius: 6px;
  padding: 6px 10px; font-size: 12px; cursor: pointer; font-weight: 600;
  white-space: nowrap;
}
.hint { font-size: 12px; color: #9ca3af; margin: 8px 0 12px; line-height: 1.6; }

.legend {
  display: flex; flex-wrap: wrap; gap: 6px 10px;
  font-size: 11px; color: #d1d5db; margin-bottom: 12px;
  padding: 8px; background: rgba(255,255,255,0.05); border-radius: 6px;
}
.legend span { display: flex; align-items: center; gap: 5px; }
.dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }

/* Значок снега */
.snow-badge {
  width: 18px; height: 18px; border-radius: 50%;
  border: 3px solid #dc2626;
  background: white;
  display: inline-flex;
  box-shadow: 0 1px 4px rgba(0,0,0,0.45);
  flex-shrink: 0;
}
.snow-badge.cleared { background: #dc2626; }

#search-input {
  width: 100%; padding: 8px; border-radius: 6px; border: 1px solid #374151;
  background: #111827; color: white; font-size: 13px; margin-bottom: 12px;
}
#search-input::placeholder { color: #6b7280; }

#map { flex: 1; min-height: 0; background: #e5e7eb; }

.list-item {
  display: flex; gap: 10px; padding: 8px;
  border-radius: 6px; cursor: pointer; align-items: flex-start;
  transition: background 0.15s; margin-bottom: 2px;
}
.list-item:hover { background: #374151; }
.list-item .dot { margin-top: 4px; }
.item-body { flex: 1; min-width: 0; }
.item-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.code { font-size: 14px; font-weight: 700; color: #f9fafb; }
.status-text { font-size: 11px; color: #9ca3af; }
.addr { font-size: 12px; color: #d1d5db; margin-top: 2px; word-break: break-word; }
.comment-preview { font-size: 11px; color: #9ca3af; margin-top: 2px; font-style: italic; }

/* Маркер на карте */
.hydrant-marker { background: transparent; border: none; }
.marker-wrap {
  display: flex; flex-direction: column; align-items: center;
  transform: translate(-50%, -100%);
  pointer-events: auto; cursor: pointer;
}
.marker-label {
  font-size: 12px; font-weight: 800; color: #111827;
  background: rgba(255,255,255,0.97); padding: 2px 6px;
  border-radius: 4px; border: 1px solid #9ca3af;
  white-space: nowrap; margin-bottom: 3px;
  box-shadow: 0 1px 4px rgba(0,0,0,0.35);
}
.marker-dot {
  width: 28px; height: 28px; border-radius: 50%;
  border: 3px solid white; position: relative;
  box-shadow: 0 2px 8px rgba(0,0,0,0.5);
}
.marker-dot.status-dismantled { opacity: 0.65; border-style: dashed; }
.marker-dot .snow-badge {
  position: absolute; right: -13px; top: -13px;
  width: 24px; height: 24px; border-width: 4px;
  box-shadow: 0 2px 6px rgba(0,0,0,0.55);
}

/* Модальное окно */
.modal {
  position: fixed; inset: 0; background: rgba(0,0,0,0.55);
  display: flex; align-items: center; justify-content: center; z-index: 10000;
}
.modal-content {
  background: white; padding: 20px; border-radius: 12px;
  width: 90%; max-width: 480px; max-height: 90vh; overflow-y: auto;
  position: relative; box-shadow: 0 20px 60px rgba(0,0,0,0.3);
}
.close {
  position: absolute; right: 16px; top: 12px;
  font-size: 28px; cursor: pointer; color: #9ca3af; line-height: 1;
}
.close:hover { color: #374151; }
.modal-content h2 { margin: 0 0 16px; font-size: 18px; }

label { display: block; margin-bottom: 12px; font-size: 14px; color: #374151; position: relative; }
input, select, textarea {
  width: 100%; padding: 8px; border: 1px solid #d1d5db;
  border-radius: 6px; font-size: 14px; margin-top: 4px;
  font-family: inherit; background: white;
}
input:focus, select:focus, textarea:focus {
  outline: none; border-color: #2563eb;
  box-shadow: 0 0 0 3px rgba(37,99,235,0.1);
}
textarea { resize: vertical; }

.code-input { display: flex; align-items: center; margin-top: 4px; }
.code-prefix {
  background: #e5e7eb; padding: 8px 10px;
  border: 1px solid #d1d5db; border-right: none;
  border-radius: 6px 0 0 6px; font-weight: 700; color: #374151;
  font-size: 14px;
}
.code-input input { margin-top: 0; border-radius: 0 6px 6px 0; }

.checkbox-label {
  display: flex; align-items: center; gap: 8px;
  cursor: pointer; font-weight: 500;
}
.checkbox-label input[type="checkbox"] {
  width: 18px; height: 18px; margin: 0; cursor: pointer;
}
.char-counter { float: right; font-size: 11px; color: #9ca3af; }

.buttons { display: flex; gap: 8px; margin-top: 16px; }
button {
  flex: 1; padding: 10px; border: none; border-radius: 6px;
  background: #2563eb; color: white; cursor: pointer;
  font-size: 14px; font-weight: 500;
}
button:hover { background: #1d4ed8; }
button.danger { background: #dc2626; }
button.danger:hover { background: #b91c1c; }
.preview { max-width: 100%; max-height: 200px; border-radius: 6px; margin-top: 8px; display: block; }

.loading {
  position: fixed; inset: 0; background: rgba(0,0,0,0.55);
  display: flex; align-items: center; justify-content: center;
  color: white; font-size: 18px; font-weight: 600; z-index: 20000;
  padding: 20px; text-align: center;
}

/* Кнопка сворачивания на телефоне */
.sidebar-toggle {
  display: none;
  background: #374151;
  color: white;
  border: none;
  border-radius: 6px;
  padding: 6px 10px;
  font-size: 13px;
  cursor: pointer;
  margin-left: 8px;
  white-space: nowrap;
}

@media (max-width: 768px) {
  #app-screen { flex-direction: column; }

  #sidebar {
    width: 100%;
    max-height: 42vh;
    padding: 10px 12px;
    flex-shrink: 0;
    z-index: 500;
  }

  .sidebar-header { margin-bottom: 6px; }
  #sidebar h1 { font-size: 16px; }
  .hint { display: none; }
  .legend { margin-bottom: 8px; padding: 6px; font-size: 10px; }

  .sidebar-toggle { display: inline-block; }

  /* Свернутое состояние: скрываем всё кроме заголовка и поиска */
  #sidebar.collapsed {
    max-height: none;
    padding-bottom: 10px;
  }
  #sidebar.collapsed .legend,
  #sidebar.collapsed .hint,
  #sidebar.collapsed #list {
    display: none !important;
  }
  #sidebar.collapsed #search-input {
    margin-bottom: 0;
  }

  /* Старую кнопку выхода в шапке прячем на телефоне */
  #sidebar .sidebar-header #logout-btn {
    display: none;
  }
}
