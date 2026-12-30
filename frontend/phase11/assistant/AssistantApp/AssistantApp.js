import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=1474e7a552157b3a';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=1474e7a552157b3a';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
