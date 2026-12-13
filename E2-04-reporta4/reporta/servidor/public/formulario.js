document.addEventListener('DOMContentLoaded', async () => {
  const formulario = document.getElementById('formulario-ocorrencia');
  if (!formulario) return;

  const categoriaInput = document.getElementById('categoria');
  const descricaoInput = document.getElementById('descricao');
  const fotografiaInput = document.getElementById('fotografia');
  const fotografiaStatus = document.getElementById('estado-fotografia');
  const latitudeInput = document.getElementById('latitude');
  const longitudeInput = document.getElementById('longitude');
  const precisaoInput = document.getElementById('precisao');
  const submeterButton = document.getElementById('submeter-ocorrencia');
  const localizacaoButton = document.getElementById('obter-localizacao');
  const mapButton = document.getElementById('ajustar-mapa');
  const mapElement = document.getElementById('mapa');
  const mapOffline = document.getElementById('mapa-offline');
  const precisionWarning = document.getElementById('aviso-precisao');
  const formMessage = document.getElementById('mensagem-formulario');
  const candidatePanel = document.getElementById('painel-candidatas');
  const candidateList = document.getElementById('lista-candidatas');
  const cancelCandidatesButton = document.getElementById('cancelar-candidatas');
  const atualizarButton = document.getElementById('atualizar-ocorrencias');
  const listMessage = document.getElementById('estado-lista');
  const occurrenceList = document.getElementById('lista-ocorrencias');
  const adminTokenInput = document.getElementById('token-admin');
  const adminMessage = document.getElementById('estado-administracao');
  const apiStatus = document.getElementById('estado-api');
  const photoDialog = document.getElementById('dialogo-fotografia');
  const photoImage = document.getElementById('imagem-fotografia');
  const photoDialogMessage = document.getElementById('estado-dialogo-fotografia');
  const photoCloseButton = document.getElementById('fechar-fotografia');
  const categoryNames = new Map();
  const categoryRadius = new Map();
  const formFields = [
    categoriaInput,
    descricaoInput,
    fotografiaInput,
    latitudeInput,
    longitudeInput,
    precisaoInput,
    localizacaoButton
  ];

  const PHOTO_LIMIT = 300 * 1024;          // bytes
  const SIMILAR_TIMEOUT = 3000;            // ms
  const MANUAL_PRECISION = 5;              // m, quando o ponto é ajustado no mapa
  const DEFAULT_CENTER = [39.5, -8.0];

  let categoriesLoaded = false;
  let categoryCount = 0;
  let formBusy = false;
  let listBusy = false;
  let candidateDraft = null;
  let photoBlob = null;
  let photoPending = null;
  let photoObjectUrl = null;
  let listNotice = '';
  let map = null;
  let marker = null;
  let leafletLoading = null;

  function showMessage(element, message, isError = false) {
    element.textContent = message;
    element.classList.toggle('erro', isError);
  }

  function errorMessage(error) {
    if (error.retryAfter) {
      return `${error.message} Tente novamente dentro de ${error.retryAfter} segundos.`;
    }
    return error.message || 'Ocorreu um erro inesperado.';
  }

  async function requestJson(url, options) {
    let response;
    try {
      response = await fetch(url, options);
    } catch (error) {
      throw new Error('Não foi possível contactar o servidor. Verifique a ligação e tente novamente.');
    }

    let data;
    try {
      data = await response.json();
    } catch (error) {
      throw new Error(`O servidor devolveu uma resposta inválida (HTTP ${response.status}).`);
    }

    if (!response.ok) {
      const error = new Error(data.erro || `O pedido falhou (HTTP ${response.status}).`);
      error.status = response.status;
      error.retryAfter = response.headers.get('Retry-After');
      throw error;
    }
    return data;
  }

  function setFormBusy(busy) {
    formBusy = busy;
    for (const field of formFields) {
      field.disabled = busy || (field === categoriaInput && !categoriesLoaded);
    }
    submeterButton.disabled = busy || !categoriesLoaded;
  }

  function readLocation() {
    const latText = latitudeInput.value.trim();
    const lngText = longitudeInput.value.trim();
    if (!latText || !lngText) {
      throw new Error('Indique a latitude e a longitude.');
    }

    const lat = Number(latText);
    const lng = Number(lngText);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 ||
        !Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw new Error('As coordenadas indicadas não são válidas.');
    }
    return { lat, lng };
  }

  function updateListButton() {
    try {
      readLocation();
      atualizarButton.disabled = listBusy || !navigator.onLine;
    } catch (error) {
      atualizarButton.disabled = true;
    }
  }

  function createTextElement(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    element.textContent = text;
    return element;
  }

  function formatDate(value) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toLocaleString('pt-PT') : 'Data indisponível';
  }

  function stateName(state) {
    const labels = {
      aberta: 'Aberta',
      'em-resolucao': 'Em resolução',
      resolvida: 'Resolvida'
    };
    return labels[state] || state;
  }

  /* ---------- rede e estado ---------- */

  function updateApiStatus() {
    if (!categoriesLoaded) return;
    if (navigator.onLine) {
      showMessage(apiStatus, `Com ligação · ${categoryCount} categorias disponíveis.`);
    } else {
      showMessage(apiStatus, 'Sem ligação · a funcionar offline com os dados guardados neste dispositivo.');
    }
  }

  function updateMapAvailability() {
    const online = navigator.onLine;
    mapButton.disabled = !online;
    mapOffline.hidden = online;
    if (!online) mapElement.hidden = true;
  }

  /* ---------- ocorrências próximas ---------- */

  function renderOccurrence(occurrence, options = {}) {
    const card = document.createElement('article');
    card.className = 'ocorrencia';

    const header = document.createElement('div');
    header.className = 'ocorrencia-cabecalho';
    const title = createTextElement(
      'h3',
      '',
      categoryNames.get(occurrence.categoria) || occurrence.categoria
    );
    const badge = createTextElement('span', 'estado-ocorrencia', stateName(occurrence.estado));
    if (occurrence.estado === 'em-resolucao') badge.classList.add('em-resolucao');
    if (occurrence.estado === 'resolvida') badge.classList.add('resolvida');
    header.append(title, badge);

    const description = createTextElement('p', 'ocorrencia-descricao', occurrence.descricao);
    const details = document.createElement('div');
    details.className = 'ocorrencia-detalhes';
    const communicationLabel = occurrence.comunicacoes === 1
      ? '1 comunicação'
      : `${occurrence.comunicacoes} comunicações`;
    details.append(
      createTextElement('span', '', communicationLabel),
      createTextElement('span', '', `${Number(occurrence.localizacao.lat).toFixed(5)}, ${Number(occurrence.localizacao.lng).toFixed(5)}`),
      createTextElement('span', '', formatDate(occurrence.atualizadaEm || occurrence.criadaEm))
    );

    card.append(header, description, details);

    const feedback = createTextElement('p', 'mensagem mensagem-cartao', '');
    if (occurrence.temFotografia) {
      const photoButton = createTextElement('button', 'botao-secundario', 'Ver fotografia');
      photoButton.type = 'button';
      photoButton.addEventListener('click', () => openPhoto(occurrence.id));
      card.append(photoButton);
    }

    if (options.actions) {
      const actions = document.createElement('div');
      actions.className = 'acoes-ocorrencia';
      const commentLabel = createTextElement('label', '', 'Comentário ao reforçar (opcional)');
      const commentInput = document.createElement('input');
      commentInput.type = 'text';
      commentInput.maxLength = 500;
      commentInput.placeholder = 'Até 500 caracteres';
      commentInput.setAttribute('aria-label', `Comentário para reforçar ${occurrence.categoria}`);

      // O reforço fica guardado em IndexedDB; quem o envia é o service worker.
      const reinforceButton = createTextElement('button', 'botao-secundario', 'Apoiar ocorrência');
      reinforceButton.type = 'button';
      reinforceButton.addEventListener('click', async () => {
        reinforceButton.disabled = true;
        try {
          const pending = {
            tipo: 'reforco',
            ocorrenciaId: occurrence.id,
            original: {
              categoria: occurrence.categoria,
              descricao: occurrence.descricao,
              localizacao: { ...occurrence.localizacao }
            }
          };
          const comment = commentInput.value.trim();
          if (comment) pending.comentario = comment;
          await BD.acrescentarPendente(pending, await Reporta.obterIdentidade());
          commentInput.value = '';
          showMessage(feedback, 'Reforço guardado neste dispositivo. Será enviado assim que for possível.');
          Reporta.atualizarVista();
          Reporta.pedirSync().catch(() => {});
        } catch (error) {
          showMessage(feedback, errorMessage(error), true);
        } finally {
          reinforceButton.disabled = false;
        }
      });

      const adminActions = document.createElement('div');
      adminActions.className = 'acoes-administracao';
      const stateLabel = createTextElement('label', '', 'Alterar estado');
      const stateSelect = document.createElement('select');
      stateSelect.setAttribute('aria-label', `Novo estado para ${occurrence.categoria}`);
      for (const state of ['aberta', 'em-resolucao', 'resolvida']) {
        const option = document.createElement('option');
        option.value = state;
        option.textContent = stateName(state);
        stateSelect.append(option);
      }
      stateSelect.value = occurrence.estado;

      const saveStateButton = createTextElement('button', 'botao-secundario', 'Guardar estado');
      saveStateButton.type = 'button';
      saveStateButton.addEventListener('click', async () => {
        const adminToken = adminTokenInput.value.trim();
        if (!adminToken) {
          showMessage(adminMessage, 'Introduza o token de administrador antes de guardar.', true);
          adminTokenInput.focus();
          return;
        }

        saveStateButton.disabled = true;
        showMessage(adminMessage, 'A atualizar o estado...');
        try {
          await requestJson(`/v1/admin/ocorrencias/${encodeURIComponent(occurrence.id)}`, {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              'X-Admin-Token': adminToken
            },
            body: JSON.stringify({ estado: stateSelect.value })
          });
          showMessage(adminMessage, 'Estado atualizado.');
          listNotice = 'Estado da ocorrência atualizado.';
          await loadNearbyOccurrences();
          Reporta.pedirSync().catch(() => {});
        } catch (error) {
          showMessage(adminMessage, errorMessage(error), true);
        } finally {
          saveStateButton.disabled = false;
        }
      });
      adminActions.append(stateLabel, stateSelect, saveStateButton);

      actions.append(commentLabel, commentInput, reinforceButton, adminActions, feedback);
      card.append(actions);
    } else if (options.feedback) {
      card.append(feedback);
    }

    return card;
  }

  function renderOccurrences(container, occurrences, options = {}) {
    container.replaceChildren();
    for (const occurrence of occurrences) {
      container.append(renderOccurrence(occurrence, options));
    }
  }

  function createBbox(location) {
    const latDelta = 0.01;
    const lngDelta = Math.min(
      180,
      latDelta / Math.max(Math.cos(location.lat * Math.PI / 180), 0.01)
    );
    return [
      Math.max(-180, location.lng - lngDelta),
      Math.max(-90, location.lat - latDelta),
      Math.min(180, location.lng + lngDelta),
      Math.min(90, location.lat + latDelta)
    ].join(',');
  }

  async function loadNearbyOccurrences() {
    let location;
    try {
      location = readLocation();
    } catch (error) {
      showMessage(listMessage, error.message, true);
      updateListButton();
      return;
    }
    if (!navigator.onLine) {
      showMessage(listMessage, 'Sem ligação: as ocorrências próximas só podem ser consultadas com rede.', true);
      return;
    }

    listBusy = true;
    updateListButton();
    showMessage(listMessage, 'A carregar ocorrências...');
    try {
      const occurrences = await requestJson(`/v1/ocorrencias?bbox=${encodeURIComponent(createBbox(location))}`);
      if (!Array.isArray(occurrences)) {
        throw new Error('O servidor devolveu uma lista de ocorrências inválida.');
      }
      renderOccurrences(occurrenceList, occurrences, { actions: true });
      if (listNotice) {
        showMessage(listMessage, listNotice);
        listNotice = '';
      } else {
        showMessage(listMessage, `${occurrences.length} ocorrência${occurrences.length === 1 ? '' : 's'} ativa${occurrences.length === 1 ? '' : 's'} na área.`);
      }
    } catch (error) {
      occurrenceList.replaceChildren();
      showMessage(listMessage, `Não foi possível carregar as ocorrências: ${errorMessage(error)}`, true);
    } finally {
      listBusy = false;
      updateListButton();
    }
  }

  /* ---------- fotografia ---------- */

  function loadImage(file) {
    if (window.createImageBitmap) return createImageBitmap(file);
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Não foi possível ler a fotografia.')); };
      image.src = url;
    });
  }

  // Reduz a fotografia num canvas até caber em 300 KB (JPEG).
  async function shrinkPhoto(file) {
    const image = await loadImage(file);
    const width = image.width || image.naturalWidth;
    const height = image.height || image.naturalHeight;
    let scale = Math.min(1, 1600 / Math.max(width, height));
    let quality = 0.85;
    for (let attempt = 0; attempt < 14; attempt += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= PHOTO_LIMIT) return blob;
      if (quality > 0.5) quality -= 0.1;
      else scale *= 0.8;
    }
    throw new Error('Não foi possível reduzir a fotografia até 300 KB.');
  }

  /* ---------- localização e mapa ---------- */

  function updatePrecisionWarning() {
    const radius = categoryRadius.get(categoriaInput.value);
    const precision = Number(precisaoInput.value);
    if (radius && precisaoInput.value.trim() !== '' && Number.isFinite(precision) && precision > radius) {
      precisionWarning.textContent = `Atenção: a precisão (±${Math.round(precision)} m) é pior do que o raio desta categoria (${radius} m). ` +
        'Pode ajustar o ponto no mapa.';
      precisionWarning.hidden = false;
    } else {
      precisionWarning.hidden = true;
    }
  }

  function setLocation(lat, lng, precision) {
    latitudeInput.value = Number(lat).toFixed(6);
    longitudeInput.value = Number(lng).toFixed(6);
    precisaoInput.value = String(Math.round(precision));
    clearCandidatesAfterEdit();
    updatePrecisionWarning();
    updateListButton();
    if (marker) marker.setLatLng([lat, lng]);
  }

  function loadLeaflet() {
    if (window.L) return Promise.resolve();
    if (!leafletLoading) {
      leafletLoading = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/vendor/leaflet/leaflet.js';
        script.onload = resolve;
        script.onerror = () => { leafletLoading = null; reject(new Error('Não foi possível carregar o mapa.')); };
        document.head.append(script);
      });
    }
    return leafletLoading;
  }

  async function openMap() {
    if (!navigator.onLine) {
      mapOffline.hidden = false;
      return;
    }
    try {
      await loadLeaflet();
    } catch (error) {
      showMessage(formMessage, error.message, true);
      return;
    }
    mapElement.hidden = false;
    let center = DEFAULT_CENTER;
    let zoom = 6;
    try {
      const location = readLocation();
      center = [location.lat, location.lng];
      zoom = 18;
    } catch (error) { /* sem coordenadas ainda: centro por omissão */ }

    if (!map) {
      map = L.map(mapElement).setView(center, zoom);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© colaboradores do OpenStreetMap'
      }).addTo(map);
      marker = L.marker(center, { draggable: true }).addTo(map);
      marker.on('dragend', () => {
        const point = marker.getLatLng();
        setLocation(point.lat, point.lng, MANUAL_PRECISION);
      });
      map.on('click', (event) => {
        marker.setLatLng(event.latlng);
        setLocation(event.latlng.lat, event.latlng.lng, MANUAL_PRECISION);
      });
    } else {
      map.setView(center, zoom);
      marker.setLatLng(center);
    }
    map.invalidateSize();
  }

  /* ---------- gravação das pendentes (IndexedDB) ---------- */

  async function readReportDraft() {
    const description = descricaoInput.value.trim();
    if (!categoryNames.has(categoriaInput.value)) {
      throw new Error('Escolha uma categoria.');
    }
    if (description.length < 10 || description.length > 500) {
      throw new Error('A descrição deve ter entre 10 e 500 caracteres.');
    }
    const location = readLocation();
    const precisionText = precisaoInput.value.trim();
    const precision = precisionText ? Number(precisionText) : 0;
    if (!Number.isFinite(precision) || precision < 0) {
      throw new Error('A precisão deve ser um número igual ou superior a zero.');
    }
    if (photoPending) await photoPending;
    if (fotografiaInput.files[0] && !photoBlob) {
      throw new Error('A fotografia não pôde ser preparada. Escolha outra ou retire-a.');
    }
    return {
      categoria: categoriaInput.value,
      descricao: description,
      localizacao: { ...location, precisao: precision },
      fotografia: photoBlob
    };
  }

  async function afterSave(message) {
    const savedLocation = {
      lat: latitudeInput.value,
      lng: longitudeInput.value,
      precisao: precisaoInput.value
    };
    candidateDraft = null;
    candidatePanel.hidden = true;
    candidateList.replaceChildren();
    formulario.reset();
    photoBlob = null;
    photoPending = null;
    latitudeInput.value = savedLocation.lat;
    longitudeInput.value = savedLocation.lng;
    precisaoInput.value = savedLocation.precisao;
    fotografiaStatus.textContent = 'Sem fotografia selecionada.';
    precisionWarning.hidden = true;
    setFormBusy(false);
    updateListButton();
    showMessage(formMessage, message);
    await Reporta.atualizarVista();
    Reporta.pedirSync().catch(() => {});
  }

  async function savePendingOccurrence(draft, rejectedIds) {
    const pending = {
      tipo: 'ocorrencia',
      categoria: draft.categoria,
      descricao: draft.descricao,
      localizacao: draft.localizacao
    };
    if (draft.fotografia) pending.fotografia = draft.fotografia;
    if (rejectedIds.length) pending.recusadas = rejectedIds;
    await BD.acrescentarPendente(pending, await Reporta.obterIdentidade());
    await afterSave('Comunicação guardada neste dispositivo. Será enviada assim que for possível.');
  }

  async function savePendingReinforcement(draft, occurrence) {
    const original = {
      categoria: draft.categoria,
      descricao: draft.descricao,
      localizacao: draft.localizacao
    };
    if (draft.fotografia) original.fotografia = draft.fotografia;
    await BD.acrescentarPendente(
      { tipo: 'reforco', ocorrenciaId: occurrence.id, original },
      await Reporta.obterIdentidade()
    );
    await afterSave('Reforço guardado neste dispositivo. Será enviado assim que for possível.');
  }

  /* ---------- candidatas ---------- */

  // Com ligação, pergunta ao servidor; se não responder em 3 s (ou falhar), segue sem candidatas.
  async function fetchSimilar(draft) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SIMILAR_TIMEOUT);
    try {
      const query = new URLSearchParams({
        categoria: draft.categoria,
        lat: String(draft.localizacao.lat),
        lng: String(draft.localizacao.lng)
      });
      const response = await fetch(`/v1/ocorrencias/semelhantes?${query}`, {
        signal: controller.signal,
        cache: 'no-store'
      });
      if (!response.ok) return [];
      const data = await response.json();
      return Array.isArray(data.candidatas) ? data.candidatas : [];
    } catch (error) {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  function renderCandidates(candidates) {
    candidateList.replaceChildren();
    const rejected = new Set();
    for (const candidate of candidates) {
      const occurrence = candidate.ocorrencia;
      const card = document.createElement('article');
      card.className = 'candidata';
      const title = createTextElement(
        'h4',
        '',
        categoryNames.get(occurrence.categoria) || occurrence.categoria
      );
      const description = createTextElement('p', '', occurrence.descricao);
      const communicationLabel = occurrence.comunicacoes === 1
        ? '1 comunicação'
        : `${occurrence.comunicacoes} comunicações`;
      const distance = createTextElement(
        'p',
        'detalhe-candidata',
        `${Math.round(candidate.distancia)} m · ${communicationLabel}`
      );
      card.append(title);
      if (occurrence.temFotografia) {
        const photo = document.createElement('img');
        photo.src = `/v1/ocorrencias/${encodeURIComponent(occurrence.id)}/fotografia`;
        photo.alt = 'Fotografia da ocorrência existente';
        photo.loading = 'lazy';
        card.append(photo);
      }
      card.append(description, distance);

      const actions = document.createElement('div');
      actions.className = 'acoes-candidata';
      const thisOne = createTextElement('button', 'botao-secundario botao-esta', 'É esta');
      thisOne.type = 'button';
      const another = createTextElement('button', 'botao-secundario', 'É outra');
      another.type = 'button';

      thisOne.addEventListener('click', async () => {
        if (!candidateDraft || formBusy) return;
        setFormBusy(true);
        try {
          await savePendingReinforcement(candidateDraft, occurrence);
        } catch (error) {
          showMessage(formMessage, `Não foi possível guardar: ${errorMessage(error)}`, true);
          setFormBusy(false);
        }
      });

      another.addEventListener('click', async () => {
        if (!candidateDraft || formBusy) return;
        rejected.add(occurrence.id);
        card.classList.add('recusada');
        actions.replaceChildren(createTextElement('p', 'estado-recusada', '✕ Recusada: é uma ocorrência diferente.'));
        // Recusadas todas as candidatas, a comunicação é uma ocorrência nova.
        if (rejected.size === candidates.length) {
          setFormBusy(true);
          try {
            await savePendingOccurrence(candidateDraft, Array.from(rejected));
          } catch (error) {
            showMessage(formMessage, `Não foi possível guardar: ${errorMessage(error)}`, true);
            setFormBusy(false);
          }
        }
      });

      actions.append(thisOne, another);
      card.append(actions);
      candidateList.append(card);
    }
  }

  function clearCandidatesAfterEdit() {
    if (!candidateDraft || formBusy) return;
    candidateDraft = null;
    candidatePanel.hidden = true;
    candidateList.replaceChildren();
    showMessage(formMessage, 'Os dados foram alterados. Verifique novamente as ocorrências semelhantes.');
  }

  /* ---------- fotografia da lista (janela) ---------- */

  async function openPhoto(id) {
    if (typeof photoDialog.showModal !== 'function') {
      showMessage(photoDialogMessage, 'Este browser não suporta a janela de fotografias.', true);
      return;
    }

    photoImage.hidden = true;
    photoDialog.showModal();
    showMessage(photoDialogMessage, 'A carregar fotografia...');
    try {
      const response = await fetch(`/v1/ocorrencias/${encodeURIComponent(id)}/fotografia`);
      if (!response.ok) {
        let errorData;
        try {
          errorData = await response.json();
        } catch (error) {
          throw new Error(`Não foi possível carregar a fotografia (HTTP ${response.status}).`);
        }
        throw new Error(errorData.erro || `Não foi possível carregar a fotografia (HTTP ${response.status}).`);
      }
      const image = await response.blob();
      if (photoObjectUrl) URL.revokeObjectURL(photoObjectUrl);
      photoObjectUrl = URL.createObjectURL(image);
      photoImage.src = photoObjectUrl;
      photoImage.hidden = false;
      showMessage(photoDialogMessage, '');
    } catch (error) {
      showMessage(photoDialogMessage, errorMessage(error), true);
    }
  }

  /* ---------- categorias ---------- */

  function fillCategories(categories) {
    const selected = categoriaInput.value;
    categoryNames.clear();
    categoryRadius.clear();
    categoriaInput.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Selecione uma categoria';
    categoriaInput.append(placeholder);
    for (const category of categories) {
      categoryNames.set(category.id, category.nome);
      categoryRadius.set(category.id, category.raio);
      Reporta.categorias.set(category.id, { nome: category.nome, raio: category.raio });
      const option = document.createElement('option');
      option.value = category.id;
      option.textContent = category.nome;
      categoriaInput.append(option);
    }
    categoriaInput.value = selected;
    categoryCount = categories.length;
    categoriesLoaded = true;
    setFormBusy(formBusy);
  }

  async function loadCategories() {
    let categories = null;
    try {
      categories = await requestJson('/v1/categorias');
      if (!Array.isArray(categories) || categories.length === 0) {
        throw new Error('O servidor não disponibilizou categorias.');
      }
      BD.guardarCategorias(categories).catch(() => {});
    } catch (error) {
      // Sem servidor ou sem rede: usa as últimas categorias recebidas.
      categories = await BD.lerCategorias();
      if (!categories.length) {
        categoriaInput.replaceChildren();
        const option = document.createElement('option');
        option.value = '';
        option.textContent = 'Categorias indisponíveis';
        categoriaInput.append(option);
        showMessage(apiStatus, `Não foi possível ligar ao servidor: ${errorMessage(error)}`, true);
        showMessage(formMessage, 'O formulário fica indisponível até o servidor responder pela primeira vez.', true);
        return;
      }
    }
    fillCategories(categories);
    updateApiStatus();
    Reporta.atualizarVista();
  }

  /* ---------- eventos ---------- */

  formulario.addEventListener('input', clearCandidatesAfterEdit);
  formulario.addEventListener('change', clearCandidatesAfterEdit);

  fotografiaInput.addEventListener('change', () => {
    const file = fotografiaInput.files[0];
    photoBlob = null;
    photoPending = null;
    if (!file) {
      fotografiaStatus.textContent = 'Sem fotografia selecionada.';
      return;
    }
    fotografiaStatus.textContent = 'A preparar a fotografia...';
    photoPending = shrinkPhoto(file).then((blob) => {
      photoBlob = blob;
      fotografiaStatus.textContent = `${file.name} · reduzida para ${(blob.size / 1024).toFixed(1)} KB`;
    }).catch((error) => {
      fotografiaStatus.textContent = error.message;
    });
  });

  formulario.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (formBusy || !categoriesLoaded) return;
    setFormBusy(true);
    try {
      const draft = await readReportDraft();
      const candidates = navigator.onLine ? await fetchSimilar(draft) : [];
      if (candidates.length === 0) {
        // Sem ligação, sem resposta em 3 s ou sem candidatas: grava diretamente uma pendente.
        await savePendingOccurrence(draft, []);
      } else {
        candidateDraft = draft;
        renderCandidates(candidates);
        candidatePanel.hidden = false;
        showMessage(formMessage, `Encontrámos ${candidates.length} ocorrência${candidates.length === 1 ? '' : 's'} semelhante${candidates.length === 1 ? '' : 's'}. Diga se é a mesma ou outra.`);
        candidatePanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        setFormBusy(false);
      }
    } catch (error) {
      showMessage(formMessage, `Não foi possível guardar: ${errorMessage(error)}`, true);
      setFormBusy(false);
    }
  });

  cancelCandidatesButton.addEventListener('click', () => {
    candidateDraft = null;
    candidatePanel.hidden = true;
    candidateList.replaceChildren();
    showMessage(formMessage, 'Pode editar os dados e voltar a verificar.');
  });

  localizacaoButton.addEventListener('click', () => {
    if (!navigator.geolocation) {
      showMessage(formMessage, 'Este browser não disponibiliza geolocalização.', true);
      return;
    }

    localizacaoButton.disabled = true;
    showMessage(formMessage, 'A obter a localização...');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        localizacaoButton.disabled = false;
        setLocation(position.coords.latitude, position.coords.longitude, position.coords.accuracy);
        showMessage(formMessage, `Localização obtida (precisão aproximada de ${Math.round(position.coords.accuracy)} m).`);
        if (navigator.onLine) loadNearbyOccurrences();
      },
      (error) => {
        localizacaoButton.disabled = false;
        const messages = {
          1: 'A permissão de localização foi recusada.',
          2: 'Não foi possível determinar a localização.',
          3: 'A obtenção da localização excedeu o tempo limite.'
        };
        showMessage(formMessage, messages[error.code] || 'Não foi possível obter a localização.', true);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  });

  mapButton.addEventListener('click', openMap);
  categoriaInput.addEventListener('change', updatePrecisionWarning);
  precisaoInput.addEventListener('input', updatePrecisionWarning);
  latitudeInput.addEventListener('input', () => {
    updateListButton();
    try {
      const location = readLocation();
      if (marker) marker.setLatLng([location.lat, location.lng]);
    } catch (error) { /* coordenadas incompletas */ }
  });
  longitudeInput.addEventListener('input', () => {
    updateListButton();
    try {
      const location = readLocation();
      if (marker) marker.setLatLng([location.lat, location.lng]);
    } catch (error) { /* coordenadas incompletas */ }
  });
  atualizarButton.addEventListener('click', loadNearbyOccurrences);

  window.addEventListener('online', () => {
    updateMapAvailability();
    updateListButton();
    loadCategories();
  });
  window.addEventListener('offline', () => {
    updateMapAvailability();
    updateApiStatus();
    updateListButton();
  });

  photoCloseButton.addEventListener('click', () => photoDialog.close());
  photoDialog.addEventListener('close', () => {
    photoImage.removeAttribute('src');
    photoImage.hidden = true;
    if (photoObjectUrl) {
      URL.revokeObjectURL(photoObjectUrl);
      photoObjectUrl = null;
    }
  });

  updateMapAvailability();
  try {
    Reporta.definirCidadao(await BD.obterIdentidade());
  } catch (error) {
    showMessage(formMessage, `Não foi possível abrir a base de dados: ${error.message}`, true);
    return;
  }
  await loadCategories();
});
