const sources = [
  {
    name: "Equicord",
    description: "An independently maintained Vencord fork with its own plugin collection and client integrations.",
    url: "https://github.com/Equicord/Equicord",
    catalog: "https://equicord.org/plugins",
    host: "Equicord client mod",
    color: "equicord",
    letter: "E",
    tags: ["Plugins", "Themes", "Client mod"]
  },
  {
    name: "Vencord",
    description: "A Discord modification with a large built-in plugin library, themes, and browser support.",
    url: "https://github.com/Vendicated/Vencord",
    catalog: "https://vencord.dev/plugins",
    host: "Vencord client mod",
    color: "vencord",
    letter: "V",
    tags: ["Plugins", "Themes", "Browser"]
  },
  {
    name: "Endcord",
    description: "A Vencord-based client modification with its own plugin set and desktop app options.",
    url: "https://github.com/Endcord/Endcord",
    catalog: "https://endcord.com",
    host: "Endcord client mod",
    color: "endcord",
    letter: "E",
    tags: ["Plugins", "Themes", "Desktop"]
  }
];

const cardsElement = document.querySelector("#source-cards");
const emptyState = document.querySelector("#empty-state");
const searchInput = document.querySelector("#search");
const savedCount = document.querySelector("#saved-count");
const sectionTitle = document.querySelector("#section-title");
const breadcrumbCurrent = document.querySelector("#breadcrumb-current");
const badgeGameInput = document.querySelector("#badge-game");
const badgeHoursInput = document.querySelector("#badge-hours");
const badgeMinutesInput = document.querySelector("#badge-minutes");
const badgePreviewGame = document.querySelector("#badge-preview-game");
const badgePreviewTime = document.querySelector("#badge-preview-time");
const badgeStorageKey = "dancord-local-badge";
const defaultBadge = { game: "Sample Game", hours: 12, minutes: 34 };
const soundFilesInput = document.querySelector("#sound-files");
const soundListElement = document.querySelector("#sound-list");
const soundStatus = document.querySelector("#sound-status");
const stopSoundButton = document.querySelector("#stop-sound");
const playableExtensions = new Set(["mp3", "wav", "ogg", "m4a", "flac", "webm"]);

let activeFilter = "All";
let activeView = "catalog";
let savedSources = loadSaved();
let badgeSettings = loadBadgeSettings();
let soundClips = [];
let activeAudio = null;
let activeObjectUrl = null;

function loadSaved() {
  try {
    const stored = JSON.parse(localStorage.getItem("unified-saved-sources") || "[]");
    return Array.isArray(stored) ? stored.filter(name => sources.some(source => source.name === name)) : [];
  } catch (error) {
    console.warn("Could not read saved sources from local storage.", error);
    return [];
  }
}

function saveSources() {
  try {
    localStorage.setItem("unified-saved-sources", JSON.stringify(savedSources));
  } catch (error) {
    console.warn("Could not save sources to local storage.", error);
  }
}

function loadBadgeSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem(badgeStorageKey) || "null");
    if (!stored || typeof stored !== "object") return { ...defaultBadge };
    return {
      game: typeof stored.game === "string" ? stored.game.slice(0, 40) : defaultBadge.game,
      hours: Number.isInteger(stored.hours) ? Math.min(99999, Math.max(0, stored.hours)) : defaultBadge.hours,
      minutes: Number.isInteger(stored.minutes) ? Math.min(59, Math.max(0, stored.minutes)) : defaultBadge.minutes
    };
  } catch (error) {
    console.warn("Could not read the local badge settings.", error);
    return { ...defaultBadge };
  }
}

function saveBadgeSettings() {
  try {
    localStorage.setItem(badgeStorageKey, JSON.stringify(badgeSettings));
  } catch (error) {
    console.warn("Could not save the local badge settings.", error);
  }
}

function renderBadge() {
  badgeGameInput.value = badgeSettings.game;
  badgeHoursInput.value = String(badgeSettings.hours);
  badgeMinutesInput.value = String(badgeSettings.minutes);
  badgePreviewGame.textContent = badgeSettings.game.trim() || "Game title";
  badgePreviewTime.textContent = `${badgeSettings.hours}h ${String(badgeSettings.minutes).padStart(2, "0")}m`;
}

function stopLocalPlayback() {
  if (activeAudio) {
    activeAudio.onended = null;
    activeAudio.onerror = null;
    activeAudio.pause();
    activeAudio.currentTime = 0;
  }
  if (activeObjectUrl) URL.revokeObjectURL(activeObjectUrl);
  activeAudio = null;
  activeObjectUrl = null;
  stopSoundButton.disabled = true;
}

function renderSoundClips() {
  soundListElement.replaceChildren();
  if (soundClips.length === 0) {
    const emptyMessage = document.createElement("p");
    emptyMessage.className = "sound-empty";
    emptyMessage.textContent = "Your selected clips will appear here.";
    soundListElement.append(emptyMessage);
    return;
  }

  soundClips.forEach(file => {
    const item = document.createElement("div");
    item.className = "sound-item";

    const name = document.createElement("span");
    name.className = "sound-name";
    name.textContent = file.name;
    name.title = file.name;

    const playButton = document.createElement("button");
    playButton.className = "sound-play";
    playButton.type = "button";
    playButton.textContent = "Play locally";
    playButton.setAttribute("aria-label", `Play ${file.name} locally`);
    playButton.addEventListener("click", () => playLocalClip(file));

    item.append(name, playButton);
    soundListElement.append(item);
  });
}

function playLocalClip(file) {
  stopLocalPlayback();
  activeObjectUrl = URL.createObjectURL(file);
  activeAudio = new Audio(activeObjectUrl);
  stopSoundButton.disabled = false;
  soundStatus.textContent = `Playing locally: ${file.name}`;

  activeAudio.onended = () => {
    stopLocalPlayback();
    soundStatus.textContent = "Playback finished.";
  };
  activeAudio.onerror = () => {
    stopLocalPlayback();
    soundStatus.textContent = `This browser could not play ${file.name}.`;
  };
  activeAudio.play().catch(error => {
    stopLocalPlayback();
    soundStatus.textContent = `Could not play ${file.name}.`;
    console.error("Local audio playback failed.", error);
  });
}

function render() {
  const query = searchInput.value.trim().toLowerCase();
  const visibleSources = sources.filter(source => {
    const matchesSource = activeFilter === "All" || source.name === activeFilter;
    const matchesView = activeView !== "saved" || savedSources.includes(source.name);
    const matchesQuery = `${source.name} ${source.description} ${source.tags.join(" ")}`.toLowerCase().includes(query);
    return matchesSource && matchesView && matchesQuery;
  });

  cardsElement.innerHTML = visibleSources.map(source => {
    const isSaved = savedSources.includes(source.name);
    return `
      <article class="source-card">
        <div class="card-top">
          <div class="source-logo ${source.color}" aria-hidden="true">${source.letter}</div>
          <button class="save-button${isSaved ? " saved" : ""}" type="button" data-save="${source.name}" aria-label="${isSaved ? "Remove " + source.name + " from saved sources" : "Save " + source.name}" aria-pressed="${isSaved}">${isSaved ? "★" : "☆"}</button>
        </div>
        <div class="card-copy">
          <div class="card-title-row">
            <h3>${source.name}</h3>
            <span class="host-label"><span class="source-dot ${source.color}"></span>${source.host}</span>
          </div>
          <p>${source.description}</p>
        </div>
        <div class="tag-list">${source.tags.map(tag => `<span>${tag}</span>`).join("")}</div>
        <div class="card-actions">
          <a class="card-primary" href="${source.catalog}" target="_blank" rel="noopener noreferrer">Browse project <span aria-hidden="true">↗</span></a>
          <a class="card-secondary" href="${source.url}" target="_blank" rel="noopener noreferrer" aria-label="View ${source.name} on GitHub">GitHub</a>
        </div>
      </article>
    `;
  }).join("");

  emptyState.hidden = visibleSources.length !== 0;
  savedCount.textContent = String(savedSources.length);
  sectionTitle.textContent = activeView === "saved" ? "Saved sources" : "Browse plugin sources";
  breadcrumbCurrent.textContent = activeView === "saved" ? "Saved" : activeFilter === "All" ? "All sources" : activeFilter;
}

function setFilter(filter) {
  activeFilter = filter;
  document.querySelectorAll("[data-filter]").forEach(button => {
    button.classList.toggle("active", button.dataset.filter === filter);
  });
  render();
}

document.querySelectorAll(".filter-chip").forEach(button => {
  button.addEventListener("click", () => {
    activeView = "catalog";
    document.querySelectorAll(".nav-item").forEach(item => item.classList.toggle("selected", item.dataset.view === "catalog"));
    setFilter(button.dataset.filter);
  });
});

document.querySelectorAll(".source-nav-item").forEach(button => {
  button.addEventListener("click", () => {
    activeView = "catalog";
    document.querySelectorAll(".nav-item").forEach(item => item.classList.toggle("selected", item.dataset.view === "catalog"));
    setFilter(button.dataset.filter);
    document.querySelector("#catalog").scrollIntoView({ behavior: "smooth" });
  });
});

document.querySelectorAll(".nav-item").forEach(button => {
  button.addEventListener("click", () => {
    activeView = button.dataset.view;
    activeFilter = "All";
    document.querySelectorAll(".nav-item").forEach(item => item.classList.toggle("selected", item === button));
    document.querySelectorAll("[data-filter]").forEach(filterButton => filterButton.classList.toggle("active", filterButton.dataset.filter === "All"));
    render();
  });
});

cardsElement.addEventListener("click", event => {
  const saveButton = event.target.closest("[data-save]");
  if (!saveButton) return;

  const name = saveButton.dataset.save;
  savedSources = savedSources.includes(name)
    ? savedSources.filter(savedName => savedName !== name)
    : [...savedSources, name];
  saveSources();
  render();
});

searchInput.addEventListener("input", render);

function updateBadgeSettings() {
  badgeSettings = {
    game: badgeGameInput.value.slice(0, 40),
    hours: Math.min(99999, Math.max(0, Math.trunc(Number(badgeHoursInput.value) || 0))),
    minutes: Math.min(59, Math.max(0, Math.trunc(Number(badgeMinutesInput.value) || 0)))
  };
  saveBadgeSettings();
  renderBadge();
}

[badgeGameInput, badgeHoursInput, badgeMinutesInput].forEach(input => {
  input.addEventListener("input", updateBadgeSettings);
});

document.querySelector("#reset-badge").addEventListener("click", () => {
  badgeSettings = { ...defaultBadge };
  saveBadgeSettings();
  renderBadge();
});

soundFilesInput.addEventListener("change", event => {
  stopLocalPlayback();
  const selectedFiles = Array.from(event.target.files || []);
  const acceptedFiles = selectedFiles.filter(file => {
    const extension = file.name.split(".").pop().toLowerCase();
    return file.type.startsWith("audio/") || playableExtensions.has(extension);
  });
  soundClips = acceptedFiles;
  renderSoundClips();
  soundStatus.textContent = acceptedFiles.length === selectedFiles.length
    ? `${acceptedFiles.length} clip${acceptedFiles.length === 1 ? "" : "s"} ready for local playback.`
    : `${acceptedFiles.length} audio clip${acceptedFiles.length === 1 ? "" : "s"} ready; non-audio files were skipped.`;
  soundFilesInput.value = "";
});

stopSoundButton.addEventListener("click", () => {
  stopLocalPlayback();
  soundStatus.textContent = "Playback stopped.";
});

window.addEventListener("beforeunload", stopLocalPlayback);

document.addEventListener("keydown", event => {
  if (event.key === "/" && !["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)) {
    event.preventDefault();
    searchInput.focus();
  }
  if (event.key === "Escape" && document.activeElement === searchInput) {
    searchInput.value = "";
    searchInput.blur();
    render();
  }
});

render();
renderBadge();
