import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=1fc8b9d200d79382';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=1fc8b9d200d79382';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
