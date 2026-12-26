const formulaire = document.querySelector('form');
let bouton;

formulaire.addEventListener('submit', (evenement) => {
  bouton = evenement.submitter;
  if (bouton) bouton.disabled = true;
});

window.addEventListener('pageshow', () => {
  if (bouton) bouton.disabled = false;
});
