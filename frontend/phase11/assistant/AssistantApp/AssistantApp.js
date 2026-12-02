import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=17feb698eaffa78a';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=17feb698eaffa78a';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
