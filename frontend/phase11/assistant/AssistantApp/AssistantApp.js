import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=ec4918c6311cc950';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=ec4918c6311cc950';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
