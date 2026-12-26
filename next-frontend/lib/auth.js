const TOKEN_KEY = "qrdine:token";
const USER_KEY = "qrdine:user";

const getStore = () => {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage || null;
  } catch {
    return null;
  }
};

export function getToken() {
  if (typeof window === "undefined") return null;
  try {
    const store = getStore();
    if (store) {
      const sessionToken = store.getItem(TOKEN_KEY);
      if (sessionToken) return sessionToken;
    }
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token) {
  if (typeof window === "undefined") return;
  try {
    const store = getStore();
    if (store) store.setItem(TOKEN_KEY, token);
    // Avoid cross-tab logout by not sharing tokens in localStorage
    window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Ignore storage quota/access errors
  }
}

export function getUser() {
  if (typeof window === "undefined") return null;
  try {
    const store = getStore();
    const raw = (store && store.getItem(USER_KEY)) || window.localStorage.getItem(USER_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function setUser(user) {
  if (typeof window === "undefined") return;
  try {
    const store = getStore();
    if (store) store.setItem(USER_KEY, JSON.stringify(user || null));
    // Avoid cross-tab user overwrite
    window.localStorage.removeItem(USER_KEY);
  } catch {
    // Ignore storage quota/access errors
  }
}

export function clearToken() {
  if (typeof window === "undefined") return;
  try {
    const store = getStore();
    if (store) {
      store.removeItem(TOKEN_KEY);
      store.removeItem(USER_KEY);
    }
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(USER_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function authHeaders() {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
