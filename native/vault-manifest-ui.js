export const MANIFEST_BUTTON='[data-native-manifest-export]';

export const manifestSettingsHTML=()=>`<section class="settings-section" aria-labelledby="sloy-manifest-title">
 <div class="settings-row"><div class="settings-row-copy"><h2 id="sloy-manifest-title">Перенос настроек</h2>
 <p>Сохранить действующие правила «Папки и даты» в корень подключённого хранилища. Существующий sloy.json не будет перезаписан.</p></div>
 <button type="button" class="secondary-button" data-native-manifest-export>Создать sloy.json</button></div>
 <p class="form-note" data-native-manifest-status role="status"></p>
</section>`;

export async function exportSavedVaultLayout(invoke,vaultPath){
 await invoke('vault_manifest_export',{vaultPath});
 return 'sloy.json создан в корне хранилища.';
}
