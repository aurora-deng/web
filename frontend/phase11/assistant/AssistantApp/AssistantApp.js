import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=7880b04b366674dc';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=7880b04b366674dc';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
