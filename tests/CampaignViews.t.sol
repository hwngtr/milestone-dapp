// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {CampaignFactory} from "../contracts/CampaignFactory.sol";
import {ICampaign} from "../contracts/interfaces/ICampaign.sol";

/// @notice Read-only views used by the web client without changing campaign authority.
contract CampaignViewsTest is Test {
    uint96 internal constant DEPOSIT = 0.01 ether;
    uint96 internal constant GOAL = 10 ether;
    uint64 internal constant FUNDING_PERIOD = 7 days;
    uint32 internal constant WINDOW = 5 days;

    CampaignFactory internal factory;
    ICampaign internal campaign;

    address internal creator = makeAddr("creator");
    address internal donor1 = makeAddr("donor1");
    address internal donor2 = makeAddr("donor2");
    address internal donor3 = makeAddr("donor3");
    address internal stranger = makeAddr("stranger");

    function setUp() public {
        vm.warp(1_800_000_000);
        vm.deal(address(this), 1000 ether);
        factory = new CampaignFactory(DEPOSIT);
        vm.deal(creator, 1000 ether);
        vm.prank(creator);
        factory.createCampaign{value: DEPOSIT}(
            "Read view campaign", "r2://uri", GOAL, uint64(block.timestamp + FUNDING_PERIOD), _milestones(), WINDOW
        );
        campaign = ICampaign(factory.campaignAt(0));
    }

    function _milestones() internal pure returns (uint96[] memory amounts) {
        amounts = new uint96[](3);
        amounts[0] = 4 ether;
        amounts[1] = 3 ether;
        amounts[2] = 3 ether;
    }

    function _contribute(address donor, uint96 amount) internal {
        vm.deal(donor, amount);
        vm.prank(donor);
        campaign.contribute{value: amount}();
    }

    function _activate() internal {
        _contribute(donor1, 4 ether);
        _contribute(donor2, 3 ether);
        _contribute(donor3, 3 ether);
        vm.warp(block.timestamp + FUNDING_PERIOD);
        campaign.finalizeOutcome();
    }

    function _deliver(uint8 milestoneId) internal {
        vm.prank(creator);
        campaign.deliver(milestoneId, keccak256(abi.encode("evidence", milestoneId)));
    }

    function _release(uint8 milestoneId) internal {
        _deliver(milestoneId);
        vm.warp(block.timestamp + WINDOW + 1);
        campaign.release(milestoneId);
    }

    function test_MilestoneViewInitialState() public view {
        (
            uint96 amount,
            uint40 deliveredAt,
            uint64 windowEndsAt,
            uint96 objectionWeight,
            uint256 quorum,
            ICampaign.MilestoneStatus milestoneStatus
        ) = campaign.milestoneView(0);

        assertEq(amount, 4 ether);
        assertEq(deliveredAt, 0);
        assertEq(windowEndsAt, 0);
        assertEq(objectionWeight, 0);
        assertEq(quorum, 1);
        assertEq(uint8(milestoneStatus), uint8(ICampaign.MilestoneStatus.Pending));
        assertEq(campaign.challengeWindow(), WINDOW);
        assertEq(campaign.lockedDeposit(), DEPOSIT);
        assertEq(campaign.creatorWithdrawableAmount(), 0);
        assertFalse(campaign.hasObjected(0, donor1));
    }

    function test_MilestoneViewDeliveredState() public {
        _activate();
        _deliver(0);
        (
            uint96 amount,
            uint40 deliveredAt,
            uint64 windowEndsAt,
            uint96 objectionWeight,
            uint256 quorum,
            ICampaign.MilestoneStatus milestoneStatus
        ) = campaign.milestoneView(0);

        assertEq(amount, 4 ether);
        assertEq(deliveredAt, block.timestamp);
        assertEq(windowEndsAt, uint64(block.timestamp) + WINDOW);
        assertEq(objectionWeight, 0);
        assertEq(quorum, GOAL / 2 + 1);
        assertEq(uint8(milestoneStatus), uint8(ICampaign.MilestoneStatus.ChallengeWindow));
        assertFalse(campaign.hasObjected(0, donor1));
    }

    function test_MilestoneViewObjectedState() public {
        _activate();
        _deliver(0);
        vm.prank(donor1);
        campaign.object(0);
        (,,, uint96 objectionWeight,, ICampaign.MilestoneStatus milestoneStatus) = campaign.milestoneView(0);

        assertEq(objectionWeight, 4 ether);
        assertEq(uint8(milestoneStatus), uint8(ICampaign.MilestoneStatus.ChallengeWindow));
        assertTrue(campaign.hasObjected(0, donor1));
        assertFalse(campaign.hasObjected(0, donor2));
        assertEq(uint8(campaign.status()), uint8(ICampaign.Status.Active));
    }

    function test_MilestoneViewReleasedState() public {
        _activate();
        _release(0);
        (,,, uint96 objectionWeight,, ICampaign.MilestoneStatus milestoneStatus) = campaign.milestoneView(0);

        assertEq(objectionWeight, 0);
        assertEq(uint8(milestoneStatus), uint8(ICampaign.MilestoneStatus.Released));
        assertEq(campaign.creatorWithdrawableAmount(), 4 ether);
        assertEq(campaign.lockedDeposit(), DEPOSIT);
    }

    function test_MilestoneViewVetoedState() public {
        _activate();
        _deliver(0);
        vm.prank(donor1);
        campaign.object(0);
        vm.prank(donor2);
        campaign.object(0);
        (,,, uint96 objectionWeight,, ICampaign.MilestoneStatus milestoneStatus) = campaign.milestoneView(0);

        assertEq(objectionWeight, 7 ether);
        assertEq(uint8(milestoneStatus), uint8(ICampaign.MilestoneStatus.Vetoed));
        assertEq(uint8(campaign.status()), uint8(ICampaign.Status.Canceled));
        assertEq(campaign.creatorWithdrawableAmount(), 0);
        assertEq(campaign.lockedDeposit(), DEPOSIT);
        assertTrue(campaign.hasObjected(0, donor1));
        assertTrue(campaign.hasObjected(0, donor2));
    }

    function test_RevertWhen_ViewsReadUnknownMilestone() public {
        vm.expectRevert(abi.encodeWithSelector(ICampaign.UnknownMilestone.selector, 3));
        campaign.milestoneView(3);

        vm.expectRevert(abi.encodeWithSelector(ICampaign.UnknownMilestone.selector, 255));
        campaign.hasObjected(255, donor1);
    }

    function test_ViewsArePermissionlessStaticCalls() public {
        vm.prank(stranger);
        (bool milestoneOk, bytes memory milestoneData) =
            address(campaign).staticcall(abi.encodeCall(ICampaign.milestoneView, (0)));
        vm.prank(stranger);
        (bool objectionOk, bytes memory objectionData) =
            address(campaign).staticcall(abi.encodeCall(ICampaign.hasObjected, (0, donor1)));
        vm.prank(stranger);
        (bool creditOk, bytes memory creditData) =
            address(campaign).staticcall(abi.encodeCall(ICampaign.creatorWithdrawableAmount, ()));

        assertTrue(milestoneOk);
        assertTrue(objectionOk);
        assertTrue(creditOk);
        (uint96 amount,,,,,) =
            abi.decode(milestoneData, (uint96, uint40, uint64, uint96, uint256, ICampaign.MilestoneStatus));
        assertEq(amount, 4 ether);
        assertFalse(abi.decode(objectionData, (bool)));
        assertEq(abi.decode(creditData, (uint256)), 0);
    }

    function test_CreatorWithdrawableViewTracksReleasedCredit() public {
        _activate();
        _release(0);
        assertEq(campaign.creatorWithdrawableAmount(), 4 ether);

        vm.prank(creator);
        campaign.withdraw();
        assertEq(campaign.creatorWithdrawableAmount(), 0);

        _release(1);
        _release(2);
        assertEq(uint8(campaign.status()), uint8(ICampaign.Status.Completed));
        assertEq(campaign.creatorWithdrawableAmount(), 6.01 ether);
        assertEq(campaign.lockedDeposit(), 0);

        vm.prank(creator);
        campaign.withdraw();
        assertEq(campaign.creatorWithdrawableAmount(), 0);
        assertEq(address(campaign).balance, 0);
    }
}
