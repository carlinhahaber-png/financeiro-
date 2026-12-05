// Aplica o tema salvo antes da primeira pintura (evita piscar). Sem preferência salva, segue o sistema.
try { const t = localStorage.getItem('fino-theme'); if (t) document.documentElement.dataset.theme = t; } catch { /* armazenamento indisponível */ }
