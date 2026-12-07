import { mountNavigation } from '../../shared/AppNavigation/AppNavigation.js?v=43914d5e2e64ea2c';
import { AssistantPanel } from '../../shared/AssistantPanel/AssistantPanel.js?v=43914d5e2e64ea2c';
mountNavigation('assistant');
const panel=new AssistantPanel(document.getElementById('private-friend'),{surface:'friend'});
await panel.start();window.addEventListener('pagehide',()=>panel.dispose());
