import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=4559f335b009b016';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=4559f335b009b016';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
