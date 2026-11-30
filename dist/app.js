"use strict";

const $ = (id) => document.getElementById(id);
const dom = {
  sidebar: $("sidebar"), openSidebar: $("open-sidebar"), closeSidebar: $("close-sidebar"),
  scrim: $("mobile-scrim"), newChat: $("new-chat"), history: $("history-list"),
  searchToggle: $("search-toggle"), searchWrap: $("search-wrap"), search: $("search-input"),
  stage: $("stage"), welcome: $("welcome"), conversation: $("conversation"),
  title: $("conversation-title"), messages: $("messages"), composer: $("composer"),
  prompt: $("prompt"), style: $("answer-style"), send: $("send"), toast: $("toast"),
  announcer: $("announcer"), connection: $("connection-button"), connectionLabel: $("connection-label"),
  connectionDialog: $("connection-dialog"), connectionTitle: $("connection-title"),
  connectionDescription: $("connection-description"), connectionFeedback: $("connection-feedback"),
  connect: $("connect-puter"), deleteDialog: $("delete-dialog")
};

const storageKey = "aura-chats-v1";
const model = "google/gemini-3.5-flash-lite";
const styles = {
  balanced: "Give the direct answer first, then add enough context to make it useful.",
  quick: "Keep the answer brief. Lead with the takeaway and include only essential details.",
  deep: "Give a thorough, well-structured answer with examples and caveats when they help."
};
const stored = readStorage();
let chats = stored.chats;
let active = stored.active;
let pending = null;
let queued = null;
let deleting = null;
let signingIn = false;
let toastTimer;
let storageNotice = false;
const drafts = new Map();
const errors = new Map();

dom.style.value = stored.style;

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const use = document.createElementNS(ns, "use");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", "#i-" + name);
  svg.append(use);
  return svg;
}

function action(className, name, label) {
  const button = element("button", className);
  button.type = "button";
  button.append(icon(name));
  if (label) button.append(element("span", "", label));
  return button;
}

function readStorage() {
  const defaults = { chats: [], active: null, style: "balanced" };
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) || "{}");
    const list = Array.isArray(value?.chats) ? value.chats : [];
    const valid = list.filter((chat) => typeof chat?.id === "string" &&
      typeof chat.title === "string" && Number.isFinite(chat.updated) && Array.isArray(chat.messages) &&
      chat.messages.every((message) => ["user", "assistant"].includes(message?.role) && typeof message.text === "string"));
    return {
      chats: valid.slice(0, 40),
      active: valid.some((chat) => chat.id === value.active) ? value.active : null,
      style: Object.hasOwn(styles, value?.style) ? value.style : "balanced"
    };
  } catch {
    return defaults;
  }
}

function save() {
  chats.sort((first, second) => second.updated - first.updated);
  chats = chats.slice(0, 40);
  try {
    localStorage.setItem(storageKey, JSON.stringify({ chats, active, style: dom.style.value }));
  } catch {
    if (!storageNotice) {
      storageNotice = true;
      notify("Browser storage is unavailable. Changes will last until this page closes.");
    }
  }
}

function currentChat() {
  return chats.find((chat) => chat.id === active);
}

function notify(message) {
  clearTimeout(toastTimer);
  dom.toast.textContent = message;
  dom.toast.hidden = false;
  toastTimer = setTimeout(() => { dom.toast.hidden = true; }, 4600);
}

function resizePrompt() {
  dom.prompt.style.height = "auto";
  dom.prompt.style.height = Math.min(dom.prompt.scrollHeight, 132) + "px";
  dom.send.disabled = Boolean(pending) || !dom.prompt.value.trim();
}

function setPrompt(text) {
  dom.prompt.value = text;
  drafts.set(active, text);
  resizePrompt();
}

function scrollToLatest() {
  dom.stage.scrollTop = dom.stage.scrollHeight;
}

function renderHistory() {
  const query = dom.search.value.trim().toLocaleLowerCase();
  const matching = chats.filter((chat) => !query || chat.title.toLocaleLowerCase().includes(query) ||
    chat.messages.some((message) => message.text.toLocaleLowerCase().includes(query)));
  dom.history.replaceChildren();

  if (!matching.length) {
    dom.history.append(element("p", "history-empty", query ? "No matching chats." : "Your conversations will show up here."));
    return;
  }

  for (const chat of matching) {
    const row = element("div", "history-row");
    const open = action("history-link", "message", chat.title);
    open.title = chat.title;
    if (chat.id === active) {
      row.classList.add("active");
      open.setAttribute("aria-current", "true");
    }
    open.addEventListener("click", () => chooseChat(chat.id));
    const remove = action("icon-button", "trash");
    remove.setAttribute("aria-label", "Delete " + chat.title);
    remove.title = "Delete chat";
    remove.addEventListener("click", () => {
      deleting = chat.id;
      dom.deleteDialog.returnValue = "cancel";
      dom.deleteDialog.showModal();
    });
    row.append(open, remove);
    dom.history.append(row);
  }
}

function renderConnection() {
  const connected = Boolean(window.puter?.auth?.isSignedIn());
  dom.connection.dataset.connected = String(connected);
  dom.connectionLabel.textContent = connected ? "AI connected" : "Connect AI";
  dom.connectionTitle.textContent = connected ? "Puter AI is connected" : "Connect to Puter AI";
  dom.connectionDescription.textContent = connected
    ? "Your answers use your Puter account. Chat history is saved in this browser."
    : "Sign in to use Puter’s free AI allowance. Your questions and relevant chat context are sent to Puter for answers.";
  dom.connect.textContent = signingIn ? "Connecting…" : connected ? "Done" : "Sign in to Puter";
  dom.connect.disabled = signingIn;
}

function appendInline(parent, text) {
  const tokens = /(\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g;
  let position = 0;
  for (const match of text.matchAll(tokens)) {
    parent.append(text.slice(position, match.index));
    const token = match[0];
    if (token.startsWith("\x60")) parent.append(element("code", "", token.slice(1, -1)));
    else if (token.startsWith("**")) parent.append(element("strong", "", token.slice(2, -2)));
    else {
      const linkParts = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
      const link = element("a", "", linkParts[1]);
      link.href = linkParts[2];
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      parent.append(link);
    }
    position = match.index + token.length;
  }
  parent.append(text.slice(position));
}

function appendAnswer(target, text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let paragraph = null;
  let list = null;
  let code = null;
  const fence = "\x60".repeat(3);

  for (const line of lines) {
    if (code) {
      if (line.trim() === fence) code = null;
      else code.append(line + "\n");
      continue;
    }
    if (line.trimStart().startsWith(fence)) {
      paragraph = list = null;
      const pre = element("pre");
      code = element("code");
      pre.append(code);
      target.append(pre);
      continue;
    }
    if (!line.trim()) {
      paragraph = list = null;
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.+)/);
    if (heading) {
      paragraph = list = null;
      const title = element("h" + Math.min(heading[1].length + 1, 6));
      appendInline(title, heading[2]);
      target.append(title);
      continue;
    }
    const item = line.match(/^\s*(?:([-*])|(\d+)[.)])\s+(.+)/);
    if (item) {
      paragraph = null;
      const tag = item[2] ? "OL" : "UL";
      if (!list || list.tagName !== tag) {
        list = element(tag.toLowerCase());
        if (item[2]) list.start = Number(item[2]);
        target.append(list);
      }
      const li = element("li");
      appendInline(li, item[3]);
      list.append(li);
      continue;
    }
    list = null;
    if (!paragraph) {
      paragraph = element("p");
      target.append(paragraph);
    } else paragraph.append(element("br"));
    appendInline(paragraph, line);
  }
}

function messageFrame(role) {
  const user = role === "user";
  const article = element("article", "message" + (user ? " user-message" : ""));
  const mark = element("span", "message-icon");
  mark.append(icon(user ? "user" : "sparkle"));
  const content = element("div");
  const body = element("div", "message-body");
  content.append(element("p", "message-name", user ? "You" : "Aura"), body);
  article.append(mark, content);
  return { article, content, body };
}

function renderMessage(message) {
  const { article, content, body } = messageFrame(message.role);
  if (message.role === "user") {
    body.textContent = message.text;
  } else {
    appendAnswer(body, message.text);
    const copy = action("message-copy", "copy", "Copy");
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(message.text);
        copy.replaceChildren(icon("check"), element("span", "", "Copied"));
        dom.announcer.textContent = "Answer copied";
        setTimeout(() => copy.replaceChildren(icon("copy"), element("span", "", "Copy")), 1500);
      } catch {
        notify("Clipboard is unavailable. Select the answer to copy it.");
      }
    });
    content.append(copy);
  }
  return article;
}

function renderPending(body) {
  body.replaceChildren();
  if (pending.text) {
    body.style.whiteSpace = "pre-wrap";
    body.textContent = pending.text;
    return;
  }
  const loading = element("span", "loading");
  loading.setAttribute("aria-hidden", "true");
  loading.append(element("span"), element("span"), element("span"));
  body.append(loading, element("span", "visually-hidden", "Aura is preparing an answer"));
}

function renderConversation() {
  const chat = currentChat();
  dom.welcome.hidden = Boolean(chat);
  dom.conversation.hidden = !chat;
  dom.messages.replaceChildren();
  if (!chat) {
    dom.stage.scrollTop = 0;
    return;
  }

  dom.title.textContent = chat.title;
  dom.messages.append(...chat.messages.map(renderMessage));

  if (pending?.id === chat.id) {
    const { article, body } = messageFrame("assistant");
    body.id = "pending-answer";
    renderPending(body);
    dom.messages.append(article);
  } else if (chat.messages.at(-1)?.role === "user") {
    const { article, body } = messageFrame("assistant");
    const retry = action("message-copy", "retry", "Try again");
    retry.addEventListener("click", retryAnswer);
    body.classList.add("request-error");
    body.append(element("span", "", errors.get(chat.id) || "This question is waiting for an answer."), retry);
    dom.messages.append(article);
  }
  scrollToLatest();
}

function toggleSidebar(open, restoreFocus = true) {
  dom.sidebar.classList.toggle("is-open", open);
  dom.scrim.hidden = !open;
  document.querySelector(".main").inert = open;
  dom.openSidebar.setAttribute("aria-expanded", String(open));
  if (open) dom.closeSidebar.focus();
  else if (restoreFocus) dom.openSidebar.focus();
}

function chooseChat(id) {
  active = id;
  setPrompt(drafts.get(id) || "");
  save();
  renderHistory();
  renderConversation();
  toggleSidebar(false, false);
  if (window.matchMedia("(pointer: fine)").matches) dom.prompt.focus();
}

function showConnection() {
  dom.connectionFeedback.hidden = true;
  renderConnection();
  if (!dom.connectionDialog.open) dom.connectionDialog.showModal();
}

function errorMessage(error) {
  const code = String(error?.code || error?.error?.code || error?.error || error?.name || "").toLowerCase();
  const message = String(error?.message || error?.msg || "").toLowerCase();
  const details = code + " " + message;

  if (/popup_blocked/.test(details)) return "Allow pop-ups for Aura, then try signing in again.";
  if (/auth_window_closed/.test(details)) return "The sign-in window closed. You can try again.";
  if (/unsupported_origin/.test(details)) return "Open Aura through its website or a local HTTP server to sign in.";
  if (/verification/.test(details)) return "Puter needs to verify your account. Complete verification and try again.";
  if (/credits|quota|funds|allowance|balance|usage.limit|insufficient|payment/.test(details)) return "Puter reported an account or usage limit. Check your Puter account and try again.";
  if (/rate.limit|429/.test(details)) return "Puter is receiving too many requests. Give it a moment and try again.";
  if (/abort|timeout/.test(details)) return "The answer took too long. Try again when you’re ready.";
  if (!navigator.onLine) return "You’re offline. Reconnect and try again.";
  return "Aura couldn’t reach an answer. Try again in a moment.";
}

function contextFor(chat) {
  const context = [];
  let remaining = 32000;
  for (const message of chat.messages.slice(-20).reverse()) {
    if (message.text.length > remaining) break;
    context.unshift({ role: message.role, content: message.text });
    remaining -= message.text.length;
  }
  if (context[0]?.role === "assistant") context.shift();

  return [{
    role: "system",
    content: "You are Aura, a friendly, accurate question-answering assistant. Reply in the user's language unless asked otherwise. State uncertainty when appropriate and never invent sources. Use Markdown when helpful. " + styles[dom.style.value]
  }, ...context];
}

async function requestAnswer(chat) {
  if (pending) return;
  errors.delete(chat.id);
  pending = { id: chat.id, text: "" };
  resizePrompt();
  if (active === chat.id) renderConversation();
  dom.announcer.textContent = "Aura is preparing an answer";

  try {
    const signal = AbortSignal.timeout(90000);
    const response = await window.puter.ai.chat(contextFor(chat), { model, stream: true, signal, max_tokens: dom.style.value === "deep" ? 2200 : 1200 });
    for await (const part of response) {
      if (part.type === "error") throw part.error || part;
      if (part.type !== "text" || typeof part.text !== "string") continue;
      pending.text += part.text;
      const target = $("pending-answer");
      if (active === chat.id && target) {
        const nearBottom = dom.stage.scrollHeight - dom.stage.clientHeight - dom.stage.scrollTop < 110;
        renderPending(target);
        if (nearBottom) scrollToLatest();
      }
    }
    const answer = pending.text.trim();
    if (!answer) throw new Error("Empty AI response");
    if (chats.some((entry) => entry.id === chat.id)) {
      chat.messages.push({ role: "assistant", text: answer });
      chat.updated = Date.now();
      save();
      renderHistory();
      dom.announcer.textContent = "Aura’s answer is ready";
    }
  } catch (error) {
    if (chats.some((entry) => entry.id === chat.id)) {
      errors.set(chat.id, errorMessage(error));
      dom.announcer.textContent = errors.get(chat.id);
    }
  } finally {
    pending = null;
    resizePrompt();
    if (active === chat.id) renderConversation();
  }
}

function submitQuestion(text, chatId) {
  let chat = chats.find((entry) => entry.id === chatId);
  if (!chat) {
    const title = text.replace(/\s+/g, " ");
    chat = { id: crypto.randomUUID(), title: title.length > 60 ? title.slice(0, 57) + "…" : title, updated: Date.now(), messages: [] };
    chats.unshift(chat);
  }
  if (active === chatId) {
    active = chat.id;
    setPrompt("");
  }
  drafts.delete(chatId);
  chat.messages.push({ role: "user", text });
  chat.updated = Date.now();
  save();
  renderHistory();
  void requestAnswer(chat);
}

function askOrConnect(next) {
  if (pending) {
    notify("Aura is still answering. You can send another question when it’s done.");
    return;
  }
  if (!window.puter?.auth?.isSignedIn()) {
    queued = next;
    showConnection();
    return;
  }
  if (next.retry) {
    const chat = chats.find((entry) => entry.id === next.chatId);
    if (chat) void requestAnswer(chat);
  } else submitQuestion(next.text, next.chatId);
}

function retryAnswer() {
  const chat = currentChat();
  if (chat?.messages.at(-1)?.role === "user") askOrConnect({ chatId: chat.id, retry: true });
}

dom.composer.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = dom.prompt.value.trim();
  if (text) askOrConnect({ text, chatId: active });
});
dom.prompt.addEventListener("input", () => {
  drafts.set(active, dom.prompt.value);
  resizePrompt();
});
dom.prompt.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    if (dom.prompt.value.trim()) dom.composer.requestSubmit();
  }
});
dom.style.addEventListener("change", save);
dom.newChat.addEventListener("click", () => chooseChat(null));
dom.openSidebar.addEventListener("click", () => toggleSidebar(true));
dom.closeSidebar.addEventListener("click", () => toggleSidebar(false));
dom.scrim.addEventListener("click", () => toggleSidebar(false));
window.matchMedia("(max-width: 900px)").addEventListener("change", (event) => {
  if (!event.matches) toggleSidebar(false, false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && dom.sidebar.classList.contains("is-open") && !dom.deleteDialog.open) toggleSidebar(false);
});
dom.searchToggle.addEventListener("click", () => {
  const open = dom.searchWrap.hidden;
  dom.searchWrap.hidden = !open;
  dom.searchToggle.setAttribute("aria-expanded", String(open));
  if (open) dom.search.focus();
  else {
    dom.search.value = "";
    renderHistory();
  }
});
dom.search.addEventListener("input", renderHistory);

for (const button of document.querySelectorAll(".starter")) {
  button.addEventListener("click", () => {
    setPrompt(button.dataset.prompt);
    dom.prompt.focus();
    dom.prompt.setSelectionRange(dom.prompt.value.length, dom.prompt.value.length);
  });
}

dom.connection.addEventListener("click", showConnection);
dom.connectionDialog.addEventListener("close", () => {
  queued = null;
  renderConnection();
});
dom.connect.addEventListener("click", async () => {
  if (!window.puter?.auth) {
    dom.connectionFeedback.textContent = "Puter’s sign-in service hasn’t loaded. Check your connection and reload Aura.";
    dom.connectionFeedback.hidden = false;
    return;
  }
  if (window.puter.auth.isSignedIn()) {
    dom.connectionDialog.close();
    return;
  }
  signingIn = true;
  dom.connectionFeedback.hidden = true;
  renderConnection();
  try {
    await window.puter.auth.signIn();
    const next = queued;
    queued = null;
    if (dom.connectionDialog.open) dom.connectionDialog.close();
    renderConnection();
    if (next) askOrConnect(next);
    else notify("Puter AI is connected.");
  } catch (error) {
    dom.connectionFeedback.textContent = errorMessage(error);
    dom.connectionFeedback.hidden = false;
  } finally {
    signingIn = false;
    renderConnection();
  }
});

dom.deleteDialog.addEventListener("close", () => {
  const id = deleting;
  deleting = null;
  if (!id || dom.deleteDialog.returnValue !== "delete") return;
  chats = chats.filter((chat) => chat.id !== id);
  drafts.delete(id);
  errors.delete(id);
  if (active === id) {
    active = null;
    setPrompt(drafts.get(null) || "");
    renderConversation();
  }
  save();
  renderHistory();
  (dom.history.querySelector(".history-link") || dom.newChat).focus();
  notify("Chat deleted.");
});

$("puter-sdk")?.addEventListener("load", renderConnection);
window.addEventListener("focus", renderConnection);
window.addEventListener("load", renderConnection);
renderHistory();
renderConversation();
renderConnection();
resizePrompt();
