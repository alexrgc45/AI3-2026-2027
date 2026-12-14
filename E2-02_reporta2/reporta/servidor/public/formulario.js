document.addEventListener('DOMContentLoaded', () => {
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
  const formMessage = document.getElementById('mensagem-formulario');
  const candidatePanel = document.getElementById('painel-candidatas');
  const candidateList = document.getElementById('lista-candidatas');
  const confirmButton = document.getElementById('confirmar-comunicacao');
  const atualizarButton = document.getElementById('atualizar-ocorrencias');
  const listMessage = document.getElementById('estado-lista');
  const occurrenceList = document.getElementById('lista-ocorrencias');
  const changesButton = document.getElementById('atualizar-alteracoes');
  const restartCursorButton = document.getElementById('reiniciar-cursor');
  const changesMessage = document.getElementById('estado-alteracoes');
  const changesList = document.getElementById('lista-alteracoes');
  const cursorLabel = document.getElementById('cursor-atual');
  const adminTokenInput = document.getElementById('token-admin');
  const adminMessage = document.getElementById('estado-administracao');
  const photoDialog = document.getElementById('dialogo-fotografia');
  const photoImage = document.getElementById('imagem-fotografia');
  const photoDialogMessage = document.getElementById('estado-dialogo-fotografia');
  const photoCloseButton = document.getElementById('fechar-fotografia');
  const categoryNames = new Map();
  const pendingReinforcements = new Map();
  const formFields = [
    categoriaInput,
    descricaoInput,
    fotografiaInput,
    latitudeInput,
    longitudeInput,
    precisaoInput,
    localizacaoButton
  ];

  let categoriesLoaded = false;
  let formBusy = false;
  let listBusy = false;
  let candidateDraft = null;
  let pendingCreate = null;
  let photoObjectUrl = null;
  let listNotice = '';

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

  function createUuid() {
    if (!crypto.randomUUID) {
      throw new Error('Este browser não suporta a criação de identificadores seguros.');
    }
    return crypto.randomUUID();
  }

  function getCitizenId() {
    let citizenId = localStorage.getItem('reporta-cidadao');
    if (!citizenId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(citizenId)) {
      citizenId = createUuid();
      localStorage.setItem('reporta-cidadao', citizenId);
    }
    return citizenId;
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

  function setCursorLabel(cursor) {
    cursorLabel.textContent = `Cursor guardado: ${cursor}`;
  }

  function getSavedCursor() {
    const cursor = Number(localStorage.getItem('reporta-cursor') || '0');
    return Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : 0;
  }

  function updateListButton() {
    try {
      readLocation();
      atualizarButton.disabled = listBusy;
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

      const reinforceButton = createTextElement('button', 'botao-secundario', 'Apoiar ocorrência');
      reinforceButton.type = 'button';
      reinforceButton.addEventListener('click', async () => {
        reinforceButton.disabled = true;
        try {
          const body = commentInput.value.trim()
            ? { comentario: commentInput.value.trim() }
            : {};
          const bodyText = JSON.stringify(body);
          let pending = pendingReinforcements.get(occurrence.id);
          if (!pending || pending.body !== bodyText) {
            pending = { body: bodyText, key: createUuid() };
            pendingReinforcements.set(occurrence.id, pending);
          }

          showMessage(feedback, 'A enviar reforço...');
          const result = await requestJson(`/v1/ocorrencias/${encodeURIComponent(occurrence.id)}/reforcos`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Cidadao': getCitizenId(),
              'Idempotency-Key': pending.key
            },
            body: pending.body
          });
          pendingReinforcements.delete(occurrence.id);
          const messages = {
            reforcada: 'Obrigado. O seu apoio foi registado.',
            'ja-comunicada': 'Já tinha comunicado esta ocorrência.'
          };
          listNotice = messages[result.resultado] || 'Reforço registado.';
          await loadNearbyOccurrences();
          await loadChanges();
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
          await loadChanges();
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

  async function loadChanges() {
    changesButton.disabled = true;
    showMessage(changesMessage, 'A sincronizar alterações...');
    try {
      const cursor = getSavedCursor();
      const data = await requestJson(`/v1/ocorrencias/alteracoes?desde=${cursor}`, {
        headers: { 'X-Cidadao': getCitizenId() }
      });
      if (!Array.isArray(data.alteracoes) || !Number.isSafeInteger(data.cursor)) {
        throw new Error('O servidor devolveu alterações inválidas.');
      }

      localStorage.setItem('reporta-cursor', String(data.cursor));
      setCursorLabel(data.cursor);
      renderOccurrences(changesList, data.alteracoes);
      const count = data.alteracoes.length;
      const message = count === 0
        ? 'Não há alterações novas para este cidadão.'
        : count === 1
          ? '1 atualização recebida.'
          : `${count} atualizações recebidas.`;
      showMessage(changesMessage, message);
    } catch (error) {
      showMessage(changesMessage, `Não foi possível sincronizar: ${errorMessage(error)}`, true);
    } finally {
      changesButton.disabled = false;
    }
  }

  function readPhotoFile(file) {
    if (!file) return Promise.resolve(null);
    if (file.type !== 'image/jpeg') {
      return Promise.reject(new Error('A fotografia tem de estar no formato JPEG.'));
    }
    if (file.size > 300 * 1024) {
      return Promise.reject(new Error('A fotografia não pode ultrapassar 300 KB.'));
    }

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.addEventListener('load', () => {
        if (typeof reader.result !== 'string') {
          reject(new Error('Não foi possível ler a fotografia.'));
          return;
        }
        resolve(reader.result);
      });
      reader.addEventListener('error', () => {
        reject(new Error('Não foi possível ler a fotografia.'));
      });
      reader.readAsDataURL(file);
    });
  }

  async function readReportDraft() {
    const description = descricaoInput.value.trim();
    if (description.length < 10 || description.length > 500) {
      throw new Error('A descrição deve ter entre 10 e 500 caracteres.');
    }
    const location = readLocation();
    const precisionText = precisaoInput.value.trim();
    const precision = precisionText ? Number(precisionText) : 0;
    if (!Number.isFinite(precision) || precision < 0) {
      throw new Error('A precisão deve ser um número igual ou superior a zero.');
    }
    const photo = await readPhotoFile(fotografiaInput.files[0]);
    return {
      categoria: categoriaInput.value,
      descricao: description,
      localizacao: { ...location, precisao: precision },
      fotografia: photo
    };
  }

  function renderCandidates(candidates) {
    candidateList.replaceChildren();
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
        `${candidate.distancia} m · ${communicationLabel}`
      );
      const label = document.createElement('label');
      label.className = 'check-recusar';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = occurrence.id;
      const text = document.createElement('span');
      text.textContent = 'É um problema diferente; não fundir com esta ocorrência';
      label.append(checkbox, text);
      card.append(title, description, distance, label);
      candidateList.append(card);
    }
  }

  async function sendReport(draft, rejectedIds) {
    const payload = { ...draft, recusadas: rejectedIds };
    const reportLocation = { ...draft.localizacao };
    const body = JSON.stringify(payload);
    if (!pendingCreate || pendingCreate.body !== body) {
      pendingCreate = { body, key: createUuid() };
    }

    showMessage(formMessage, 'A enviar comunicação...');
    const result = await requestJson('/v1/ocorrencias', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Cidadao': getCitizenId(),
        'Idempotency-Key': pendingCreate.key
      },
      body: pendingCreate.body
    });

    const messages = {
      criada: 'Ocorrência comunicada com sucesso.',
      reforcada: 'A ocorrência existente foi reforçada.',
      'ja-comunicada': 'Já tinha comunicado esta ocorrência.'
    };
    if (!messages[result.resultado]) {
      throw new Error('O servidor devolveu um resultado de comunicação desconhecido.');
    }

    showMessage(formMessage, messages[result.resultado]);
    pendingCreate = null;
    candidateDraft = null;
    candidatePanel.hidden = true;
    formulario.reset();
    latitudeInput.value = String(reportLocation.lat);
    longitudeInput.value = String(reportLocation.lng);
    precisaoInput.value = String(reportLocation.precisao);
    fotografiaStatus.textContent = 'Sem fotografia selecionada.';
    setFormBusy(false);
    updateListButton();
    await loadNearbyOccurrences();
    await loadChanges();
  }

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

  async function loadCategories() {
    try {
      const categories = await requestJson('/v1/categorias');
      if (!Array.isArray(categories) || categories.length === 0) {
        throw new Error('O servidor não disponibilizou categorias.');
      }
      for (const category of categories) {
        categoryNames.set(category.id, category.nome);
        const option = document.createElement('option');
        option.value = category.id;
        option.textContent = category.nome;
        categoriaInput.append(option);
      }
      categoriaInput.options[0].textContent = 'Selecione uma categoria';
      categoriesLoaded = true;
      setFormBusy(false);
      showMessage(document.getElementById('estado-api'), `Servidor ligado · ${categories.length} categorias disponíveis.`);
    } catch (error) {
      categoriaInput.replaceChildren();
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'Categorias indisponíveis';
      categoriaInput.append(option);
      showMessage(document.getElementById('estado-api'), `Não foi possível ligar ao servidor: ${errorMessage(error)}`, true);
      showMessage(formMessage, 'O formulário fica indisponível até o servidor responder.', true);
    }
  }

  function clearCandidatesAfterEdit() {
    if (!candidateDraft || formBusy) return;
    candidateDraft = null;
    candidatePanel.hidden = true;
    candidateList.replaceChildren();
    showMessage(formMessage, 'Os dados foram alterados. Verifique novamente as ocorrências semelhantes.');
  }

  formulario.addEventListener('input', clearCandidatesAfterEdit);
  formulario.addEventListener('change', clearCandidatesAfterEdit);

  fotografiaInput.addEventListener('change', () => {
    const file = fotografiaInput.files[0];
    if (!file) {
      fotografiaStatus.textContent = 'Sem fotografia selecionada.';
    } else if (file.type !== 'image/jpeg') {
      fotografiaStatus.textContent = 'Formato inválido: selecione uma fotografia JPEG.';
    } else if (file.size > 300 * 1024) {
      fotografiaStatus.textContent = 'A fotografia excede o limite de 300 KB.';
    } else {
      fotografiaStatus.textContent = `${file.name} · ${(file.size / 1024).toFixed(1)} KB`;
    }
  });

  formulario.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (formBusy || !categoriesLoaded) return;
    setFormBusy(true);
    try {
      const draft = await readReportDraft();
      const query = new URLSearchParams({
        categoria: draft.categoria,
        lat: String(draft.localizacao.lat),
        lng: String(draft.localizacao.lng)
      });
      const result = await requestJson(`/v1/ocorrencias/semelhantes?${query}`);
      if (!Array.isArray(result.candidatas)) {
        throw new Error('O servidor devolveu sugestões inválidas.');
      }

      candidateDraft = draft;
      if (result.candidatas.length === 0) {
        candidatePanel.hidden = true;
        await sendReport(draft, []);
      } else {
        renderCandidates(result.candidatas);
        candidatePanel.hidden = false;
        showMessage(formMessage, `Encontrámos ${result.candidatas.length} ocorrência${result.candidatas.length === 1 ? '' : 's'} semelhante${result.candidatas.length === 1 ? '' : 's'}. Reveja as sugestões antes de enviar.`);
        candidatePanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    } catch (error) {
      showMessage(formMessage, `Não foi possível verificar ou enviar: ${errorMessage(error)}`, true);
    } finally {
      setFormBusy(false);
    }
  });

  confirmButton.addEventListener('click', async () => {
    if (!candidateDraft || formBusy) return;
    setFormBusy(true);
    confirmButton.disabled = true;
    try {
      const rejectedIds = Array.from(candidateList.querySelectorAll('input[type="checkbox"]:checked'))
        .map((checkbox) => checkbox.value);
      await sendReport(candidateDraft, rejectedIds);
    } catch (error) {
      showMessage(formMessage, `Não foi possível enviar: ${errorMessage(error)}`, true);
    } finally {
      setFormBusy(false);
      confirmButton.disabled = false;
    }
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
        latitudeInput.value = position.coords.latitude.toFixed(6);
        longitudeInput.value = position.coords.longitude.toFixed(6);
        precisaoInput.value = Math.round(position.coords.accuracy);
        localizacaoButton.disabled = false;
        clearCandidatesAfterEdit();
        showMessage(formMessage, `Localização obtida (precisão aproximada de ${Math.round(position.coords.accuracy)} m).`);
        updateListButton();
        loadNearbyOccurrences();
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

  latitudeInput.addEventListener('input', updateListButton);
  longitudeInput.addEventListener('input', updateListButton);
  atualizarButton.addEventListener('click', loadNearbyOccurrences);
  changesButton.addEventListener('click', loadChanges);
  restartCursorButton.addEventListener('click', () => {
    try {
      localStorage.setItem('reporta-cursor', '0');
      setCursorLabel(0);
      loadChanges();
    } catch (error) {
      showMessage(changesMessage, `Não foi possível reiniciar o cursor: ${errorMessage(error)}`, true);
    }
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

  try {
    setCursorLabel(getSavedCursor());
  } catch (error) {
    showMessage(changesMessage, `Não foi possível ler o cursor guardado: ${errorMessage(error)}`, true);
  }
  loadCategories().then(loadChanges);
});
