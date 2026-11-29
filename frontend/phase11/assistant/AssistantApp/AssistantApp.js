import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=2dd6e49eb0414a7e';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=2dd6e49eb0414a7e';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
