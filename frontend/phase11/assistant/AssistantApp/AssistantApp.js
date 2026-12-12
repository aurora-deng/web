import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=aaa21dfee9a5e099';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=aaa21dfee9a5e099';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
