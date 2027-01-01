const api = window.REPLIKDesktop;
const $ = (id) => document.getElementById(id);
const tools = [
  ["view_screen","مشاهده صفحه","🖥️"],["view_region","مشاهده بخشی از صفحه","🔎"],
  ["move_mouse","حرکت نشانگر ماوس","🖱️"],["left_click","کلیک چپ","👆"],
  ["right_click","کلیک راست","🖱️"],["double_click","دوبار کلیک","🖱️"],
  ["drag","کشیدن و جابه‌جایی","↔️"],["scroll","پیمایش صفحه","↕️"],
  ["type_text","واردکردن متن","⌨️"],["press_key","فشردن کلید","⌨️"],
  ["open_url","بازکردن نشانی وب","🌐"],["wait","مکث و انتظار","⏱️"]
];
let engineOn = false;
let paired = false;
let busy = false;

function setStatus(label, on = false, message = label) {
  $("connectionBadge").textContent = label;
  $("connectionBadge").className = "badge " + (on ? "on" : "off");
  $("orbitState").textContent = on ? "روشن" : "خاموش";
  $("orbitState").className = "badge " + (on ? "on" : "off");
  $("orbitDescription").textContent = message;
  $("orbitMessage").textContent = message;
  $("orbitButton").classList.toggle("active", on);
  $("engineToggle").textContent = on ? "خاموش‌کردن موتور" : "روشن‌کردن موتور";
  $("sendButton").disabled = !on || !paired || busy;
}

function addMessage(role, content) {
  const node = document.createElement("div");
  node.className = "message " + role;
  node.textContent = content;
  $("chatMessages").appendChild(node);
  node.scrollIntoView({ block: "end", behavior: "smooth" });
}

function renderTools(list) {
  const host = $("toolList");
  host.replaceChildren();
  for (const [name, label, icon] of tools) {
    const definition = Array.isArray(list) ? list.find(item => item.name === name) : null;
    const enabled = definition ? definition.enabled !== false : true;
    const row = document.createElement("div");
    row.className = "tool-row";
    const info = document.createElement("div");
    info.className = "tool-info";
    const symbol = document.createElement("span");
    symbol.className = "tool-icon";
    symbol.textContent = icon;
    const meta = document.createElement("div");
    const title = document.createElement("div");
    title.className = "tool-name";
    title.textContent = label;
    const id = document.createElement("div");
    id.className = "tool-id";
    id.textContent = name;
    meta.append(title, id);
    info.append(symbol, meta);
    const toggle = document.createElement("button");
    toggle.className = "switch" + (enabled ? " on" : "");
    toggle.type = "button";
    toggle.disabled = !api?.isDesktopApp || !engineOn;
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-checked", String(enabled));
    toggle.setAttribute("aria-label", label);
    toggle.addEventListener("click", async () => {
      toggle.disabled = true;
      try {
        const next = !toggle.classList.contains("on");
        await api.setToolEnabled(name, next);
        toggle.classList.toggle("on", next);
        toggle.setAttribute("aria-checked", String(next));
      } catch (error) {
        $("toolsNote").textContent = error?.message || "ذخیره مجوز انجام نشد.";
      } finally {
        toggle.disabled = !engineOn;
      }
    });
    row.append(info, toggle);
    host.appendChild(row);
  }
  $("toolsNote").textContent = engineOn
    ? "مجوز ابزارها مستقیماً در موتور اعمال می‌شود. تأیید محلی عملیات حساس همچنان لازم است."
    : "برای تغییر مجوزها، ابتدا موتور را روشن کنید.";
}

async function refreshStatus() {
  if (!api?.isDesktopApp) return;
  try {
    const status = await api.status();
    engineOn = Boolean(status && status.running !== false);
    paired = Boolean(status?.paired);
    if (engineOn && paired) setStatus("متصل", true, "موتور روشن و جفت‌سازی شده است.");
    else if (engineOn && status?.backend) setStatus("در انتظار اتصال", true, "موتور به سرور وصل است؛ جفت‌سازی لازم است.");
    else if (engineOn) setStatus("در حال اتصال", true, "موتور روشن است و در حال اتصال به سرور است.");
    else setStatus("موتور خاموش", false, "برای کنترل دسکتاپ، موتور را روشن کنید.");
    renderTools(await api.tools().catch(() => []));
  } catch (error) {
    setStatus("خطا", false, error?.message || "وضعیت موتور دریافت نشد.");
  }
}

async function startEngine() {
  if (busy) return;
  busy = true;
  $("engineToggle").disabled = true;
  setStatus("در حال روشن‌شدن", true, "در حال راه‌اندازی موتور محلی…");
  try {
    await api.start();
    engineOn = true;
    await api.requestPairingCode();
    await refreshStatus();
  } catch (error) {
    engineOn = false;
    setStatus("خطا", false, error?.message || "موتور روشن نشد.");
  } finally {
    busy = false;
    $("engineToggle").disabled = false;
    $("sendButton").disabled = !engineOn || !paired;
    renderTools(await api.tools().catch(() => []));
  }
}

async function stopEngine() {
  if (busy) return;
  busy = true;
  $("engineToggle").disabled = true;
  try {
    await api.stop();
    engineOn = false;
    paired = false;
    $("pairingBox").hidden = true;
    setStatus("موتور خاموش", false, "موتور دسکتاپ خاموش شد.");
  } catch (error) {
    setStatus("خطا", true, error?.message || "خاموش‌کردن موتور ناموفق بود.");
  } finally {
    busy = false;
    $("engineToggle").disabled = false;
    renderTools([]);
  }
}

$("orbitButton").addEventListener("click", () => {
  $("orbitPanel").hidden = !$("orbitPanel").hidden;
  $("orbitButton").setAttribute("aria-expanded", String(!$("orbitPanel").hidden));
});
$("engineToggle").addEventListener("click", () => engineOn ? stopEngine() : startEngine());
$("pairButton").addEventListener("click", async () => {
  const code = $("pairCode").value.replace(/\D/g, "");
  if (!/^\d{6}$/.test(code)) { $("orbitMessage").textContent = "کد باید شش رقم باشد."; return; }
  $("pairButton").disabled = true;
  try {
    await api.pair(code);
    $("pairingBox").hidden = true;
    $("pairCode").value = "";
    await refreshStatus();
  } catch (error) {
    $("orbitMessage").textContent = error?.message || "اتصال انجام نشد.";
  } finally { $("pairButton").disabled = false; }
});

document.querySelectorAll(".tab").forEach(button => button.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach(tab => tab.classList.toggle("active", tab === button));
  const chat = button.dataset.tab === "chat";
  $("chatPage").hidden = !chat;
  $("toolsPage").hidden = chat;
  if (!chat) { if (engineOn) void api.tools().then(renderTools).catch(() => renderTools([])); else renderTools([]); }
}));
$("refreshTools").addEventListener("click", async () => {
  if (!engineOn) { renderTools([]); $("toolsNote").textContent = "برای دریافت وضعیت زنده ابزارها، ابتدا موتور را روشن کنید."; return; }\n  try { renderTools(await api.tools()); } catch (error) { $("toolsNote").textContent = error?.message || "فهرست ابزارها دریافت نشد."; }
});
$("chatInput").addEventListener("input", () => {
  $("sendButton").disabled = !engineOn || !paired || busy || !$("chatInput").value.trim();
});
$("chatForm").addEventListener("submit", async event => {
  event.preventDefault();
  const prompt = $("chatInput").value.trim();
  if (!prompt || !engineOn || !paired || busy) return;
  busy = true;
  $("chatInput").value = "";
  addMessage("user", prompt);
  addMessage("assistant", "در حال دریافت پاسخ از مدل و اجرای ابزارها…");
  const pending = $("chatMessages").lastElementChild;
  $("sendButton").disabled = true;
  try {
    const result = await api.chat(prompt);
    pending.textContent = result?.reply || "پاسخی دریافت نشد.";
  } catch (error) {
    pending.textContent = "خطا: " + (error?.message || String(error));
    pending.classList.add("error");
  } finally {
    busy = false;
    $("sendButton").disabled = !engineOn || !paired || !$("chatInput").value.trim();
  }
});

api?.onEvent(event => {
  if (!event?.name) return;
  const data = event.data || {};
  if (event.name === "PAIRING_REQUIRED") {
    $("pairingBox").hidden = false;
    if (typeof data.pairingCode === "string") {
      $("pairCode").value = data.pairingCode;
      $("orbitMessage").textContent = "کد اتصال دریافت شد؛ در صورت نیاز آن را وارد کنید.";
    }
  } else if (event.name === "SESSION_CREATED") {
    paired = true;
    $("pairingBox").hidden = true;
    void refreshStatus();
  } else if (event.name === "BACKEND_CONNECTED") {
    $("orbitMessage").textContent = "اتصال به سرور برقرار شد.";
  } else if (event.name === "BACKEND_DISCONNECTED") {
    paired = false;
    setStatus("ارتباط قطع شد", false, "ارتباط با سرور قطع شد.");
  } else if (event.name === "ENGINE_ERROR") {
    $("orbitMessage").textContent = data.message || "خطای موتور";
  } else if (event.name === "ENGINE_STOPPED" || event.name === "ENGINE_PROCESS_EXITED") {
    engineOn = false;
    paired = false;
    setStatus("موتور خاموش", false, "موتور دسکتاپ خاموش شد.");
    void api.tools().then(renderTools).catch(() => renderTools([]));
  }
});

renderTools([]);
setStatus("موتور خاموش", false, "برای کنترل دسکتاپ، موتور را روشن کنید.");
