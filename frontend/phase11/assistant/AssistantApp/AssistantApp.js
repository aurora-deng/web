import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=19378cc96c58ecd8';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=19378cc96c58ecd8';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
