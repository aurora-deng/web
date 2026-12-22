import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=a57629ead48a5ad2';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=a57629ead48a5ad2';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
