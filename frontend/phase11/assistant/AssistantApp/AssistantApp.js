import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=140e684974d82ee4';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=140e684974d82ee4';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
