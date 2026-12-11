const labels={
 settings:'Загружаем настройки…',
 sync:'Сверяем изменения…',
 scan:'Читаем хранилище…',
 error:'Не удалось запустить Sloy.'
};

export const startupScreenHTML=`<div id="native-startup">
 <img class="startup-logo" src="assets/sloy-logo.png" alt="Sloy" width="238" height="119">
 <span class="startup-progress" aria-hidden="true"></span>
 <p role="status" data-startup-status>${labels.settings}</p>
 <button class="secondary-button" type="button" data-startup-retry hidden>Повторить</button>
</div>`;

export function startupScreen(doc,reload){
 const screen=doc.getElementById('native-startup');
 const status=screen.querySelector('[data-startup-status]');
 const progress=screen.querySelector('.startup-progress');
 const retry=screen.querySelector('[data-startup-retry]');
 let active=true;
 retry.addEventListener('click',reload);
 return {
  stage(key){if(active)status.textContent=labels[key];},
  show(visible){if(active)screen.hidden=!visible;},
  finish(){
   active=false;
   screen.remove();
   doc.body.removeAttribute('data-native-starting');
  },
  fail(){
   screen.hidden=false;
   status.textContent=labels.error;
   progress.hidden=true;
   retry.hidden=false;
   retry.focus();
  }
 };
}
