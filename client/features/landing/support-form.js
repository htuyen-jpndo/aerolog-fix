/**
 * サポートお問い合わせフォーム
 * - バリデーション（必須・メール・電話・同意）
 * - 入力 → 確認 → 完了の3ステップ
 * - オプション: SUPPORT_API_URL を設定すると実際にAPIへ送信
 */
(function () {
  // バックエンドの問い合わせAPI（未設定の場合は送信完了のみシミュレート）
  var SUPPORT_API_URL = `${API_URL}/api/contacts`;

  var SUBJECT_LABELS = {
    '': '—',
    usage: 'ご利用について',
    billing: '料金・お支払い',
    technical: '不具合・技術的なお問い合わせ',
    other: 'その他'
  };
  var SOURCE_LABELS = {
    '': '—',
    search: '検索エンジン',
    sns: 'SNS',
    introduction: '知人の紹介',
    other: 'その他'
  };

  var form = document.getElementById('support-form');
  var formConfirm = document.getElementById('form-confirm');
  var formComplete = document.getElementById('form-complete');
  var confirmSummary = document.getElementById('form-confirm-summary');
  var backBtn = document.getElementById('form-back-btn');
  var submitBtn = document.getElementById('form-submit-btn');
  var resetBtn = document.getElementById('form-reset-btn');
  var progressSteps = document.querySelectorAll('.form-progress .form-step');

  if (!form || !formConfirm || !formComplete) return;

  function getFormData() {
    var fd = new FormData(form);
    return {
      name: (fd.get('name') || '').trim(),
      email: (fd.get('email') || '').trim(),
      tel: (fd.get('tel') || '').trim(),
      subject: fd.get('subject') || '',
      message: (fd.get('message') || '').trim(),
      source: fd.get('source') || '',
      privacy_agree: fd.get('privacy_agree') === 'on'
    };
  }

  function validateEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  function validateTel(value) {
    return /^[\d\-+\s()]+$/.test(value) && value.replace(/\D/g, '').length >= 10;
  }

  function validateForm() {
    var data = getFormData();
    var errors = [];
    var nameEl = form.querySelector('#support-name');
    var emailEl = form.querySelector('#support-email');
    var telEl = form.querySelector('#support-tel');
    var messageEl = form.querySelector('#support-message');
    var privacyEl = form.querySelector('#support-privacy');

    clearFieldErrors();

    if (!data.name) {
      errors.push({ id: 'support-name', message: 'お名前を入力してください。' });
    }
    if (!data.email) {
      errors.push({ id: 'support-email', message: 'メールアドレスを入力してください。' });
    } else if (!validateEmail(data.email)) {
      errors.push({ id: 'support-email', message: '有効なメールアドレスを入力してください。' });
    }
    if (!data.tel) {
      errors.push({ id: 'support-tel', message: '電話番号を入力してください。' });
    } else if (!validateTel(data.tel)) {
      errors.push({ id: 'support-tel', message: '有効な電話番号を入力してください。' });
    }
    if (!data.message) {
      errors.push({ id: 'support-message', message: 'メッセージを入力してください。' });
    }
    if (!data.privacy_agree) {
      errors.push({ id: 'support-privacy', message: 'プライバシーポリシーに同意してください。' });
    }

    errors.forEach(function (err) {
      showFieldError(err.id, err.message);
    });

    return errors.length === 0;
  }

  function showFieldError(fieldId, message) {
    var field = document.getElementById(fieldId);
    if (!field) return;
    var row = field.closest('.form-row') || field.closest('.form-field');
    if (!row) row = field.closest('.form-privacy');
    if (row) {
      field.classList.add('form-input-error');
      var existing = row.querySelector('.form-error-msg');
      if (existing) existing.remove();
      var span = document.createElement('span');
      span.className = 'form-error-msg';
      span.setAttribute('role', 'alert');
      span.textContent = message;
      if (field.closest('.form-field')) {
        field.closest('.form-field').appendChild(span);
      } else if (field.closest('.form-checkbox-wrap')) {
        field.closest('.form-checkbox-wrap').appendChild(span);
      } else {
        row.appendChild(span);
      }
    }
  }

  function clearFieldErrors() {
    form.querySelectorAll('.form-input-error').forEach(function (el) {
      el.classList.remove('form-input-error');
    });
    form.querySelectorAll('.form-error-msg').forEach(function (el) {
      el.remove();
    });
  }

  function setProgressStep(step) {
    progressSteps.forEach(function (el, i) {
      el.classList.toggle('form-step-active', i === step);
    });
  }

  function buildConfirmSummary(data) {
    var rows = [
      { label: 'お名前', value: data.name || '—' },
      { label: 'メールアドレス', value: data.email || '—' },
      { label: '電話番号', value: data.tel || '—' },
      { label: '題名', value: SUBJECT_LABELS[data.subject] || '—' },
      { label: 'メッセージ', value: data.message ? escapeHtml(data.message).replace(/\n/g, '<br>') : '—' },
      { label: 'お問い合わせのきっかけ', value: SOURCE_LABELS[data.source] || '—' }
    ];
    var html = '<table class="form-confirm-table"><tbody>';
    rows.forEach(function (r) {
      html += '<tr><th>' + escapeHtml(r.label) + '</th><td>' + r.value + '</td></tr>';
    });
    html += '</tbody></table>';
    return html;
  }

  function escapeHtml(text) {
    var div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  function showSubmitError(message) {
    var wrap = formConfirm;
    var actions = formConfirm.querySelector('.form-actions-confirm');
    var el = document.getElementById('form-submit-error');
    if (!el) {
      el = document.createElement('p');
      el.id = 'form-submit-error';
      el.className = 'form-submit-error';
      el.setAttribute('role', 'alert');
      if (actions) wrap.insertBefore(el, actions);
      else wrap.appendChild(el);
    }
    el.textContent = message;
    el.hidden = false;
  }

  function clearSubmitError() {
    var el = document.getElementById('form-submit-error');
    if (el) {
      el.hidden = true;
      el.textContent = '';
    }
  }

  function showScreen(screen) {
    form.style.display = screen === 'input' ? '' : 'none';
    formConfirm.hidden = screen !== 'confirm';
    formComplete.hidden = screen !== 'complete';
    if (screen === 'input') {
      setProgressStep(0);
      clearSubmitError();
    } else if (screen === 'confirm') {
      setProgressStep(1);
      clearSubmitError();
      formConfirm.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      setTimeout(function () { backBtn.focus(); }, 100);
    } else {
      setProgressStep(2);
      setTimeout(function () { resetBtn.focus(); }, 100);
    }
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!validateForm()) {
      form.querySelector('.form-input-error, .form-error-msg')?.closest('.form-row, .form-privacy')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    var data = getFormData();
    confirmSummary.innerHTML = buildConfirmSummary(data);
    showScreen('confirm');
  });

  backBtn.addEventListener('click', function () {
    clearFieldErrors();
    showScreen('input');
  });

  submitBtn.addEventListener('click', function () {
    var data = getFormData();
    submitBtn.disabled = true;
    submitBtn.textContent = '送信中…';
    clearSubmitError();

    function done(success) {
      submitBtn.disabled = false;
      submitBtn.textContent = '送信する';
      if (success) showScreen('complete');
    }

    if (SUPPORT_API_URL) {
      fetch(SUPPORT_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: data.name,
          email: data.email,
          tel: data.tel,
          subject: data.subject,
          message: data.message,
          source: data.source
        })
      })
        .then(function (res) {
          if (res.ok) {
            done(true);
            return;
          }
          res.json().then(function (body) {
            showSubmitError(body.message || '送信に失敗しました。しばらく経ってからお試しください。');
          }).catch(function () {
            showSubmitError('送信に失敗しました。しばらく経ってからお試しください。');
          });
          done(false);
        })
        .catch(function () {
          showSubmitError('通信エラーです。接続を確認して再度お試しください。');
          done(false);
        });
    } else {
      setTimeout(function () { done(true); }, 800);
    }
  });

  resetBtn.addEventListener('click', function () {
    form.reset();
    clearFieldErrors();
    showScreen('input');
  });
})();
